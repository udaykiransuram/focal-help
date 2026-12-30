import {expect, test, type Page} from '@playwright/test'
import type {WalletChatParams, WalletProvider} from '@tensorpass/aiconnect'

// Exercise the bundled SDK and Focal tools. Replace only the extension's request
// interface, on a fresh page with no access to real AI accounts or guest credits.
test.use({serviceWorkers: 'block'})
test.beforeEach(async ({page, baseURL}) => {
  const local = new URL(baseURL!)
  expect(local.hostname).toBe('127.0.0.1')
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === local.origin ? route.continue() : route.abort())
  await page.routeWebSocket('**/*', socket => socket.close())
})

type Scenario = 'guided' | 'provider_down' | 'free_week_used' | 'account_limit' | 'stalled'

async function installWallet(page: Page, scenario: Scenario) {
  await page.addInitScript(mode => {
    const account = {connected: true, providerName: 'Test provider', model: 'fixture'}
    const requests: string[] = []
    const wallet: WalletProvider = {
      isAIWallet: true,
      host: 'extension',
      onLink: () => () => {},
      async request(method, params, emit, signal) {
        if (method === 'status' || method === 'connect') return account
        if (method !== 'chat') return {}
        const {messages, tools} = params as WalletChatParams
        const last = messages.at(-1)!
        requests.push(last.role)
        emit?.({kind: 'start', providerName: account.providerName, model: account.model})

        if (mode === 'stalled') {
          return new Promise((_, reject) => {
            signal!.addEventListener('abort', () => {
              requests.push('cancelled')
              reject(signal!.reason)
            }, {once: true})
          })
        }
        if (mode !== 'guided' && requests.length === 1) {
          throw Object.assign(new Error('Private provider details'), {
            status: mode === 'provider_down' ? 503 : 429, code: mode,
          })
        }
        if (last.role === 'user') {
          const call = tools?.some(tool => tool.name === 'current_step')
            ? {id: 'step', name: 'current_step', arguments: {}}
            : {id: 'topic', name: 'troubleshoot', arguments: {area: 'connection'}}
          return {message: {role: 'assistant', content: '', toolCalls: [call]},
            finishReason: 'toolCalls', model: account.model}
        }
        // The SDK encloses tool output in matching tags. Read Focal's JSON line,
        // keeping the answer tied to the actual step and the SDK's guard enabled.
        const payload = String(last.content).split('\n').find(line => line.startsWith('{') || line.startsWith('['))
        if (!payload) throw new Error('Missing Focal tool result')
        const result = JSON.parse(payload)
        const text = Array.isArray(result) ? result[0].heading : result.question
        emit?.({kind: 'text', delta: text})
        return {message: {role: 'assistant', content: text}, finishReason: 'stop', model: account.model}
      },
    }
    Object.assign(window, {aiwallet: wallet, fixtureRequests: requests})
  }, scenario)
}

const requests = (page: Page) => page.evaluate(() =>
  (window as Window & {fixtureRequests?: string[]}).fixtureRequests)
const button = (page: Page, name: string) => page.getByRole('button', {name, exact: true})
const stepTwo = (page: Page) => page.getByRole('heading', {name: 'Forget the old camera'})

async function askAtStepTwo(page: Page, mode: Scenario) {
  await installWallet(page, mode)
  await page.goto('/#troubleshoot/reconnect')
  await button(page, 'Next step').click()
  await expect(stepTwo(page)).toBeVisible()
  await button(page, 'Ask AI about this step').click()
}

async function backToStepTwo(page: Page) {
  await page.getByRole('link', {name: 'Back to steps'}).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(stepTwo(page)).toBeVisible()
}

test('AI tool results open the right walkthrough without another request', async ({page}) => {
  await installWallet(page, 'guided')
  await page.goto('/')
  await button(page, 'Ask AI').click()
  await button(page, 'My camera won’t connect to my phone.').click()
  const log = page.getByRole('log')
  await expect(log.getByText('What happens when you connect your camera?', {exact: true})).toBeVisible()
  await expect(log.getByRole('alert')).toHaveCount(0)
  const choices = page.getByRole('group', {name: 'What happens when you connect your camera?'})
  await expect(choices.getByRole('button')).toHaveCount(3)
  await choices.getByRole('button', {name: 'It used to connect'}).click()
  await expect(page).toHaveURL(/#troubleshoot\/reconnect$/)
  await expect(button(page, 'Step 1 of 4')).toBeVisible()
  expect(await requests(page)).toEqual(['user', 'tool'])
})

test('provider outage allows one explicit retry with the original step and citation', async ({page}) => {
  await askAtStepTwo(page, 'provider_down')
  const log = page.getByRole('log')
  await expect(log.getByRole('alert')).toContainText('is not answering right now')
  await expect(log).not.toContainText('Private provider details')
  expect(await requests(page)).toEqual(['user'])
  await button(page, 'Try again').click()
  await expect(log).toContainText('Forget the old camera')
  await expect(log.getByRole('alert')).toHaveCount(0)
  await log.getByRole('link', {name: 'Reconnect a camera the app can’t find'}).click()
  await expect(page).toHaveURL(/#guide\/reconnect$/)
  await page.getByRole('link', {name: 'Return to troubleshooting'}).click()
  await expect(stepTwo(page)).toBeVisible()
  expect(await requests(page)).toEqual(['user', 'user', 'tool'])
})

for (const [code, message] of [
  ['free_week_used', 'used this week\'s free answers'],
  ['account_limit', 'reached its usage limit'],
] as const) {
  test(`${code} explains the limit and preserves the local walkthrough`, async ({page}) => {
    await askAtStepTwo(page, code)
    await expect(page.getByRole('log').getByRole('status')).toContainText(message)
    await backToStepTwo(page)
    await button(page, 'I’m stuck on this step').click()
    await expect(page.getByRole('heading', {name: 'Help with step 2'})).toBeVisible()
    expect(await requests(page)).toEqual(['user'])
  })
}

test('a stalled provider can be stopped without losing progress', async ({page}) => {
  await askAtStepTwo(page, 'stalled')
  await expect.poll(() => requests(page)).toEqual(['user'])
  await button(page, 'Stop').click()
  await expect(page.getByRole('log')).toContainText('Answer stopped')
  await expect.poll(() => requests(page)).toEqual(['user', 'cancelled'])
  await backToStepTwo(page)
  await button(page, 'Next step').click()
  await expect(button(page, 'Step 3 of 4')).toBeVisible()
})
