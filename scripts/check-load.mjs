// Run npm run build, then npm run test:load. No production or provider requests.
import { readFileSync, readdirSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildWorker } from './build-offline.mjs'

const host = '127.0.0.1'
const levels = [1, 8, 32]
const types = {
  '': ['text/html'], '.js': ['text/javascript', 'application/javascript'],
  '.css': ['text/css'], '.jpg': ['image/jpeg'], '.svg': ['image/svg+xml'], '.woff2': ['font/woff2'],
}

function releaseFiles() {
  const dist = new URL('../dist/', import.meta.url)
  const read = path => readFileSync(new URL(path, dist))
  const assets = readdirSync(new URL('assets/', dist))
  function asset(pattern) {
    const matches = assets.filter(name => pattern.test(name))
    if (matches.length !== 1) throw new Error(`Expected one built asset matching ${pattern}. Run npm run build first.`)
    return '/assets/' + matches[0]
  }

  // All #guide and #troubleshoot routes share one document. Include the worker,
  // every asset it precaches, and the on-demand assistant script and styles.
  const worker = read('sw.js').toString()
  if (worker !== buildWorker(read)) throw new Error('Offline worker is stale. Run npm run build first.')
  const shell = JSON.parse(worker.match(/const shell = (\{[\s\S]*?\n\})/)[1])
  const paths = [...Object.keys(shell), '/sw.js', asset(/^Assistant-[\w-]+\.js$/), asset(/^Assistant-[\w-]+\.css$/)]
  const files = new Map(paths.map(path => [path, read(path === '/' ? 'index.html' : path.slice(1))]))
  if (!Object.keys(shell).some(path => path.endsWith('.js') && files.get(path).includes('Pair your camera with the Focal app'))) {
    throw new Error('Pairing guide missing from offline bundle')
  }
  return files
}

// Shuffle with a fixed seed. Each concurrency level gets the same mix, in the
// same order, with ten requests per resource and no dependence on timing.
export function schedule(paths) {
  const queue = Array.from({length: 10}, () => paths).flat()
  let seed = 1729
  for (let i = queue.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const j = Math.floor(seed / 2 ** 32 * (i + 1))
    const temp = queue[i]
    queue[i] = queue[j]
    queue[j] = temp
  }
  return queue
}

export async function verify(response, path, expected) {
  if (response.statusCode !== 200) throw new Error(`HTTP ${response.statusCode}`)
  const mime = response.headers['content-type']?.split(';')[0].trim().toLowerCase()
  if (!types[extname(path)]?.includes(mime)) throw new Error(`Unexpected content type ${mime}`)
  let offset = 0
  for await (const chunk of response) {
    if (!expected.subarray(offset, offset + chunk.length).equals(chunk)) {
      throw new Error(`Incorrect data in chunk starting at byte ${offset}`)
    }
    offset += chunk.length
  }
  if (offset !== expected.length) throw new Error(`Truncated response (${offset}/${expected.length} bytes)`)
}

async function runPhase(queue, concurrency, check) {
  const start = performance.now()
  const times = []
  let next = 0
  let failure
  await Promise.all(Array.from({length: concurrency}, async () => {
    while (!failure && next < queue.length) {
      const path = queue[next++]
      const sent = performance.now()
      try {
        await check(path)
        times.push(performance.now() - sent)
      } catch (error) {
        failure ??= `${path} failed (${error.message})`
      }
    }
  }))
  const duration = performance.now() - start
  const result = `${concurrency} concurrent · ${times.length}/${queue.length} verified`
  if (failure) throw new Error(`${result} · ${failure}`)
  times.sort((a, b) => a - b)
  const latency = p => times[Math.ceil(times.length * p / 100) - 1].toFixed(1)
  console.log(`${result} · ${duration.toFixed(1)} ms elapsed · p50 ${latency(50)} ms · p95 ${latency(95)} ms · p99 ${latency(99)} ms`)
}

async function main() {
  const files = releaseFiles()
  const {preview} = await import('vite')
  // Only use this process's own loopback preview. No proxies or redirects.
  const server = await preview({
    root: fileURLToPath(new URL('../', import.meta.url)), configFile: false, envDir: false,
    preview: {host, port: 0, strictPort: true, open: false},
  })
  const agent = new Agent({keepAlive: true, maxSockets: Math.max(...levels)})
  try {
    const {port} = server.httpServer.address()
    async function check(path) {
      const response = await new Promise((resolve, reject) => {
        get({hostname: host, port, path, agent, signal: AbortSignal.timeout(5000)}, resolve).on('error', reject)
      })
      try {
        await verify(response, path, files.get(path))
      } finally {
        if (!response.complete) response.destroy()
      }
    }
    // Stop before the first traffic burst on a missing file or mismatched build.
    for (const path of files.keys()) {
      try { await check(path) } catch (error) { throw new Error(`Preflight failed for ${path} (${error.message})`) }
    }
    const queue = schedule([...files.keys()])
    console.log(`Local Vite preview · ${files.size} resources verified before load`)
    for (const level of levels) await runPhase(queue, level, check)
  } finally {
    agent.destroy()
    await server.close()
  }
}

if (import.meta.main) await main()
