import type {IncomingMessage, ServerResponse} from 'node:http'
import {defineConfig, type PreviewServer, type ViteDevServer} from 'vite'

// Each loopback origin has its own short-lived store. Keep the production
// handler's validation and expiry behavior without calling a hosted cache.
function localCache() {
  const entries = new Map<string, {value: unknown, until: number, timer: NodeJS.Timeout}>()
  function remove(key: string) {
    clearTimeout(entries.get(key)?.timer)
    entries.delete(key)
  }
  return {
    get(key: string) {
      const entry = entries.get(key)
      if (entry && entry.until > Date.now()) return entry.value
      remove(key)
    },
    set(key: string, value: unknown, {ttl}: {ttl: number}) {
      remove(key)
      if (entries.size >= 256) throw new Error('Local pairing cache is full')
      const ms = ttl * 1000
      const timer = setTimeout(() => remove(key), ms).unref()
      entries.set(key, {value, until: Date.now() + ms, timer})
    },
    delete: remove,
    clear() { for (const key of entries.keys()) remove(key) },
  }
}

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

async function attach(server: ViteDevServer | PreviewServer) {
  const endpoint = new URL('./api/remote.js', import.meta.url)
  const {createRemoteHandler} = await import(endpoint.href)
  const handlers = new Map<string, Handler>()
  // Mount at the root so the handler receives the full request path.
  server.middlewares.use((req, res, next) => {
    if (req.url?.split('?')[0] !== '/api/remote') return next()
    const {remoteAddress, localPort} = req.socket
    const protocol = 'encrypted' in req.socket && req.socket.encrypted ? 'https:' : 'http:'
    const origin = req.headers.origin
    if (!localPort || !origin || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress ?? '') ||
        !['localhost', '127.0.0.1', '[::1]'].some(host =>
          origin === new URL(protocol + '//' + host + ':' + localPort).origin)) {
      res.writeHead(403, {'Cache-Control': 'no-store'}).end()
      return
    }
    let handler = handlers.get(origin)
    if (!handler) {
      const cache = localCache()
      server.httpServer?.once('close', cache.clear)
      handler = createRemoteHandler({cache, origin}) as Handler
      handlers.set(origin, handler)
    }
    handler(req, res).catch(next)
  })
}

export default defineConfig(({command}) => command === 'build' ? {} : {
  plugins: [{name: 'focal-loopback-pairing', configureServer: attach, configurePreviewServer: attach}],
})
