// After npm run build, run npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
// In a second terminal run node scripts/check-load.mjs. This checks static delivery only.
import { readFileSync, readdirSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { extname } from 'node:path'

const dist = new URL('../dist/', import.meta.url)
const assets = readdirSync(new URL('assets/', dist))
function asset(pattern) {
  const matches = assets.filter(name => pattern.test(name))
  if (matches.length !== 1) throw new Error(`Expected one built asset matching ${pattern}. Run npm run build first.`)
  return '/assets/' + matches[0]
}

// Home, #guide/pair and #troubleshoot all request the same document. The entry
// and its shared chunks contain the guides. The assistant chunks are normally fetched on demand.
const entry = asset(/^index-[\w-]+\.js$/)
const shared = [...readFileSync(new URL('index.html', dist), 'utf8')
  .matchAll(/<link rel="modulepreload"[^>]+href="(\/assets\/[\w.-]+\.js)"/g)].map(match => match[1])
const paths = [
  '/', entry, ...shared, asset(/^index-[\w-]+\.css$/), '/focal.jpg', '/aperture.svg',
  asset(/^inter-latin-wght-normal-[\w-]+\.woff2$/), '/sw.js',
  asset(/^Assistant-[\w-]+\.js$/), asset(/^Assistant-[\w-]+\.css$/),
]
const expected = new Map(paths.map(path =>
  [path, readFileSync(new URL(path === '/' ? 'index.html' : path.slice(1), dist))]))
if (![entry, ...shared].some(file => expected.get(file).includes('Pair your camera with the Focal app'))) {
  throw new Error('Pairing guide missing from entry bundle')
}

const concurrency = 8
const count = paths.length * 30
const agent = new Agent({ keepAlive: true, maxSockets: concurrency })

// Fixed loopback host, no redirects, no external URLs, no provider requests.
function check(path) {
  const file = expected.get(path)
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const request = get({
      hostname: '127.0.0.1', port: 4173, path, agent, signal: AbortSignal.timeout(3000),
    }, response => {
      const mime = response.headers['content-type'] ?? ''
      const kind = {'': 'text/html', '.js': 'javascript', '.css': 'text/css', '.jpg': 'image/jpeg',
        '.svg': 'image/svg+xml', '.woff2': 'font/woff2'}[extname(path)]
      response.on('error', reject)
      if (response.statusCode !== 200 || !mime.includes(kind)) {
        response.destroy(new Error(`Unexpected HTTP ${response.statusCode} or type ${mime} for ${path}`))
        return
      }
      let offset = 0
      response.on('data', chunk => {
        if (!file.subarray(offset, offset + chunk.length).equals(chunk)) {
          response.destroy(new Error(`Unexpected bytes at ${offset} in ${path}`))
        }
        offset += chunk.length
      })
      response.on('end', () => {
        if (offset !== file.length) return reject(new Error(`Truncated response for ${path}`))
        resolve(performance.now() - start)
      })
    })
    request.on('error', reject)
  })
}

try {
  // Refuse the load phase unless the running preview matches every built file.
  for (const path of paths) await check(path)
  const times = []
  let next = 0
  const start = performance.now()
  await Promise.all(Array.from({length: concurrency}, async () => {
    while (next < count) times.push(await check(paths[next++ % paths.length]))
  }))
  const duration = performance.now() - start
  times.sort((a, b) => a - b)
  const latency = p => times[Math.ceil(count * p / 100) - 1].toFixed(1)
  console.log(`Local preview · ${times.length}/${count} responses verified · ${concurrency} concurrent requests`)
  console.log(`${duration.toFixed(1)} ms elapsed · p50 ${latency(50)} ms · p95 ${latency(95)} ms · p99 ${latency(99)} ms`)
} finally {
  agent.destroy()
}
