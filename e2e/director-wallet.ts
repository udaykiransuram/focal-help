import type {Page} from '@playwright/test'
import type {WalletChatParams, WalletProvider} from '@tensorpass/aiconnect'

// Keep the bundled AI Connect client, tool loop and citations. Replace the
// wallet provider before the controller opens, and retain only message roles.
export async function installDirectorWallet(guest: Page) {
  await guest.addInitScript(() => {
    const invitation = location.hash.split('/').slice(1)
    const roles: string[] = []
    const account = {connected:true, providerName:'Test provider', model:'fixture'}
    const wallet: WalletProvider = {
      isAIWallet:true,
      host:'extension',
      onLink: () => () => {},
      async request(method, params, emit) {
        if (method === 'status' || method === 'connect') return account
        if (method !== 'chat') return {}
        const {messages, tools} = params as WalletChatParams
        const payload = JSON.stringify(params)
        if (invitation.length !== 2 || invitation.some(part => payload.includes(part)) ||
            /data:|blob:|#(?:remote\/)?join\//i.test(payload)) throw new Error('Non-private director request')
        const last = messages.at(-1)!
        roles.push(last.role)
        emit?.({kind:'start', providerName:account.providerName, model:account.model})
        if (last.role === 'user') {
          if (typeof last.content !== 'string' || !/brightness/i.test(last.content) ||
              /\d{6}/.test(last.content) || !tools?.some(tool => tool.name === 'search_guides')) {
            throw new Error('Expected a text-only director prompt and guide search')
          }
          const call = {id:'director', name:'search_guides', arguments:{query:'remote shutter'}}
          return {message:{role:'assistant', content:'', toolCalls:[call]}, finishReason:'toolCalls', model:account.model}
        }
        const line = String(last.content).split('\n').find(row => row.startsWith('['))
        const guide = line && JSON.parse(line).find((row: {id:string}) => row.id === 'remote')
        if (!guide?.summary) throw new Error('Missing remote shutter guide')
        emit?.({kind:'text', delta:guide.summary})
        return {message:{role:'assistant', content:guide.summary}, finishReason:'stop', model:account.model}
      },
    }
    Object.assign(window, {aiwallet:wallet, fixtureRoles:roles})
  })
}

export const walletRoles = (guest: Page) => guest.evaluate(() =>
  (window as Window & {fixtureRoles?:string[]}).fixtureRoles)
