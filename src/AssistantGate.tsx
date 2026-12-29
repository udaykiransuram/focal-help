import {Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode} from 'react'
import {reportFailure} from './monitoring.ts'
import {WifiOff} from 'lucide-react'
import type {Progress} from './walkthrough.ts'
import type {Request} from './Assistant.tsx'

const Assistant = lazy(() => import('./Assistant.tsx'))

// Only remember a known page for a same-tab sign-in. No free text or callback parameters.
const returnKey = 'focal.return.v1'
const isPage = (hash: unknown): hash is string =>
  typeof hash === 'string' && /^(?:#guide\/[a-z-]+|#troubleshoot(?:\/[a-z-]+)?)$/.test(hash)

export async function handleSignInReturn() {
  // Mobile wallet handoffs belong to the SDK. It consumes the fragment and leaves a draft unsent.
  if (/^#(?:tensorpass-bind|aiconnect-draft)=/.test(location.hash)) return true
  const params = new URLSearchParams(location.search)
  const candidate = params.has('code') || params.has('error')
  let returning = false
  if (candidate) {
    try {
      const {isSignInReturn} = await import('@tensorpass/aiconnect')
      returning = isSignInReturn(location.href)
    } catch { /* Keep the guides usable when the SDK isn't reachable. */ }
  }
  try {
    const page = sessionStorage.getItem(returnKey)
    sessionStorage.removeItem(returnKey)
    if (page && (returning || params.get('error') === 'access_denied') && !location.hash) {
      const {hash, expires} = JSON.parse(page)
      if (expires > Date.now() && isPage(hash)) {
        history.replaceState(history.state, '', location.pathname + location.search + hash)
      }
    }
  } catch { /* The SDK can still handle the callback if storage is unavailable. */ }
  return returning
}

// Keep guides and the current step usable even if an AI bundle or provider fails.
class PanelBoundary extends Component<{children: ReactNode, active: boolean, close: () => void}> {
  state = {failed: false}
  componentDidCatch() { reportFailure('assistant') }
  static getDerivedStateFromError() { return {failed: true} }
  render() {
    if (!this.state.failed) return this.props.children
    if (!this.props.active) return null
    return <div className="loading" role="alert">
      AI Connect couldn’t open. Guides are still available.
      <button onClick={() => location.reload()}>Reload page</button>
      <button onClick={this.props.close}>Dismiss</button>
    </div>
  }
}

export function useAssistant(returning: boolean) {
  const [loaded, setLoaded] = useState(returning)
  const [request, setRequest] = useState<Request | null>(returning ? {} : null)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [offlineHelp, setOfflineHelp] = useState(false)
  const trigger = useRef<HTMLElement | null>(null)

  useEffect(() => {
    function reconnect() { setOffline(false); setOfflineHelp(false) }
    function disconnect() { setOffline(true) }
    window.addEventListener('online', reconnect)
    window.addEventListener('offline', disconnect)
    return () => {
      window.removeEventListener('online', reconnect)
      window.removeEventListener('offline', disconnect)
    }
  }, [])

  useEffect(() => {
    if (!request) return
    function rememberPage() {
      const hash = location.hash
      if (!isPage(hash)) return
      try {
        sessionStorage.setItem(returnKey, JSON.stringify({hash, expires: Date.now() + 600000}))
      } catch { /* Remain usable in private mode. */ }
    }
    function cancelOnNavigation() { setRequest(null) }
    window.addEventListener('pagehide', rememberPage)
    window.addEventListener('hashchange', cancelOnNavigation)
    return () => {
      window.removeEventListener('pagehide', rememberPage)
      window.removeEventListener('hashchange', cancelOnNavigation)
    }
  }, [request])

  function ask(question?: string, step?: Progress) {
    if (document.activeElement instanceof HTMLElement) trigger.current = document.activeElement
    if (!navigator.onLine) {
      setOfflineHelp(true)
      return
    }
    setLoaded(true)
    setRequest({question, step})
  }

  function close() {
    setRequest(null)
    setOfflineHelp(false)
    const target = trigger.current
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus({preventScroll: true})
    })
  }

  const panel = <>
    {offlineHelp && <div className="loading" role="alert">
      AI needs internet access. You can still use the guides.
      <button onClick={close}>Dismiss</button>
    </div>}
    {loaded && <PanelBoundary active={!!request} close={close}>
      <Suspense fallback={request && <div className="loading" role="status">
        Opening AI Connect…<button onClick={close}>Cancel</button>
      </div>}>
        <aside aria-label="Focal assistant" hidden={!request}>
          <Assistant request={request} close={close}/>
        </aside>
      </Suspense>
    </PanelBoundary>}
  </>
  const status = offline && <div className="connection-note" role="status">
    <WifiOff/>You’re offline. Guides and troubleshooting still work.
  </div>
  return {ask, panel, status}
}
