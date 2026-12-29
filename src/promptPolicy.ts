import type {ConnectionState} from '@tensorpass/aiconnect'

// The SDK loads on demand. A guest using a prepared question needs a chance to
// review it and explicitly send it after the SDK has registered the interaction.
export function promptPolicy(state: ConnectionState, question?: string) {
  if (!question) return 'compose'
  if (state.status === 'checking') return 'wait'
  return state.status === 'noWallet' && state.free?.session ? 'review' : 'ask'
}
