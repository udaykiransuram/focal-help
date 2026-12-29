// The build prepends the shell paths, their integrity hashes and a release version.
const prefix = 'focal-help-shell-'
const cacheName = prefix + version

self.addEventListener('install', event => {
  // One atomic install. A redirect or a file from another release leaves the current worker intact.
  const files = Object.entries(shell).map(([path, integrity]) =>
    new Request(new URL(path, self.location.origin), {
      credentials: 'omit', cache: 'reload', redirect: 'error', integrity,
    }))
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)))
})

// Wait for the previous release's tabs to close before retiring their files.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

async function fromShell(path) {
  const cache = await caches.open(cacheName)
  return cache.match(path)
}

async function openGuide(request) {
  // A camera hotspot can leave a network request hanging even when the phone reports it is online.
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(5000) })
    if (response.status < 500) return response
    return await fromShell('/') || response
  } catch (error) {
    const fallback = await fromShell('/')
    if (fallback) return fallback
    throw error
  }
}

self.addEventListener('fetch', event => {
  const { request } = event
  const { origin, pathname, search } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin || search ||
      request.headers.has('Authorization') || request.headers.has('Range')) return

  if (request.mode === 'navigate' && pathname === '/') {
    event.respondWith(openGuide(request))
  } else if (pathname !== '/' && Object.hasOwn(shell, pathname)) {
    event.respondWith(fromShell(pathname).then(file => file || fetch(request)))
  }
})
