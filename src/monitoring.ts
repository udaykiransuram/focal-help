import {inject, pageview} from '@vercel/analytics'

const production = 'https://focal-help.vercel.app'
const preference = 'focal.diagnostics.off'
const seen = new Set<string>()
type Failure = 'script' | 'promise' | 'render' | 'assistant' | 'connection' | 'offline-install'
let enabled = false

// Never use a raw URL or a search term as an analytics path.
export function pageKind(hash: string) {
  if (hash === '' || hash === '#') return '/'
  if (/^#guide\/[a-z-]+$/.test(hash)) return '/guide'
  if (/^#troubleshoot(?:\/[a-z-]+)?$/.test(hash)) return '/troubleshoot'
  return null
}

export function browserOptOut() {
  return navigator.doNotTrack === '1' || (navigator as Navigator & {globalPrivacyControl?: boolean}).globalPrivacyControl === true
}

export function optedOut() {
  try { return browserOptOut() || localStorage.getItem(preference) === '1' } catch { return true }
}

export function setOptOut(off: boolean) {
  try {
    if (off) localStorage.setItem(preference, '1')
    else localStorage.removeItem(preference)
    if (off) enabled = false
    return true
  } catch { return false }
}

function permitted() {
  return location.origin === production && !location.search && pageKind(location.hash) !== null &&
    navigator.onLine && !optedOut()
}

export function reportFailure(kind: Failure) {
  if (!enabled || !permitted() || seen.has(kind)) return
  seen.add(kind)
  // No payload, identifiers, stack, chat content, referrer or URL parameters.
  try {
    void fetch('/api/client-error', {
      method: 'POST', mode: 'same-origin', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', keepalive: true, headers: {'X-Focal-Error': kind},
    }).catch(() => {})
  } catch { /* Reporting must never interrupt the guide. */ }
}

export function startMonitoring() {
  // Do not even load the analytics client on a sign-in callback or mobile handoff.
  if (!permitted() || enabled) return
  enabled = true
  window.addEventListener('error', () => reportFailure('script'))
  window.addEventListener('unhandledrejection', () => reportFailure('promise'))
  function view() {
    const path = pageKind(location.hash)
    if (enabled && path && permitted()) pageview({path, route: path})
  }
  inject({
    mode: 'production', disableAutoTrack: true,
    beforeSend(event) {
      const path = pageKind(location.hash)
      if (!enabled || !path || !permitted() || event.type !== 'pageview') return null
      return {type: 'pageview', url: production + path}
    },
  })
  view()
  window.addEventListener('hashchange', view)
}
