// A separate browser session for each attempt. Never send questions, credentials,
// error details or visitor data to a provider, and never count probes as visits.
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from '@playwright/test'

const origin = 'https://focal-help.vercel.app'
const stages = ['Home', 'Search', 'Guide', 'TensorPass', 'Remote', 'Diagnostics']
const failure = stage => stages.includes(stage) ? stage : 'Monitor'

export async function journey(page, base = origin) {
  if (base !== origin && base !== 'http://127.0.0.1:4181') throw new Error('Invalid probe origin')
  const button = name => page.getByRole('button', {name, exact:true})
  const show = target => target.waitFor({state:'visible'})
  page.setDefaultTimeout(10_000)
  // Block analytics, external accounts and local wallet discovery. The SDK still
  // has to render a usable account picker with the TensorPass option.
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === base && !url.pathname.startsWith('/_vercel/')
      ? route.fallback() : route.abort('blockedbyclient')
  })
  await page.routeWebSocket('**/*', socket => socket.close())
  let stage = 'Home'
  try {
    const response = await page.goto(base + '/', {waitUntil:'domcontentloaded', timeout:15_000})
    if (response?.status() !== 200 || await page.title() !== 'Focal Help Center') throw new Error()
    await show(page.getByRole('heading', {name:'How can we help?'}))
    stage = 'Search'
    await page.getByRole('combobox', {name:'Search help articles'}).fill('Camera won’t connect')
    await page.getByRole('option', {name:'Troubleshoot phone connection'}).click()
    stage = 'Guide'
    await page.getByRole('link', {name:'It used to connect'}).click()
    await button('Next step').click()
    await show(button('Step 2 of 4'))
    stage = 'TensorPass'
    await button('Ask AI').click()
    await show(page.getByRole('button', {name:/Continue with TensorPass/}))
    await button('Close').click()
    await show(button('Step 2 of 4'))
    stage = 'Remote'
    await page.goto(base + '/#remote')
    await show(button('Start camera'))
    if (await page.getByRole('img', {name:'Pairing QR code'}).count()) throw new Error()
    if ((await page.pageErrors()).length) throw new Error()
    stage = 'Diagnostics'
    const status = await page.evaluate(async () => {
      const result = await fetch('/api/client-error', {
        method:'POST', credentials:'omit', mode:'same-origin', redirect:'error',
        referrerPolicy:'no-referrer', headers:{'X-Focal-Error':'monitor'}, signal:AbortSignal.timeout(8000),
      })
      return result.status
    })
    if (status !== 204) throw new Error()
  } catch {
    // Keep public workflow annotations free of DOM data or third-party errors.
    throw new Error(stage)
  }
}

async function probe() {
  const browser = await chromium.launch({channel:'chrome', timeout:15_000})
  try {
    const page = await browser.newPage({locale:'en-US', serviceWorkers:'block'})
    await journey(page)
  } finally {
    await browser.close()
  }
}

export async function monitor(check = probe, wait = delay, log = console.log) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await check()
      log('Focal passed the browser and diagnostics checks.')
      return true
    } catch (error) {
      const stage = failure(error?.message)
      if (attempt === 2) {
        log('::error title=Focal production check failed::' + stage + ' failed on retry. See docs/operations.md.')
        return false
      }
      log(stage + ' check failed. Retrying in a new browser in 20 seconds.')
      await wait(20_000)
    }
  }
}

if (import.meta.main && !(await monitor())) process.exitCode = 1
