// Include the entry, shared module preloads and the Latin font. AI Connect and PDF chunks load on demand.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const template = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')

export function buildWorker(read) {
  const html = read('index.html').toString()
  const script = html.match(/src="(\/assets\/index-[\w-]+\.js)"/)?.[1]
  const style = html.match(/href="(\/assets\/index-[\w-]+\.css)"/)?.[1]
  if (!script || !style) throw new Error('Cannot find the Focal entry files in index.html')
  const font = read(style.slice(1)).toString().match(/\/assets\/inter-latin-wght-normal-[\w-]+\.woff2/)?.[0]
  if (!font) throw new Error('Cannot find the Latin Inter font in the entry stylesheet')

  // Shared entry chunks can change between Vite builds. Only include explicit same-origin module preloads.
  const preloads = [...html.matchAll(/<link\b[^>]*rel="modulepreload"[^>]*>/g)]
    .map(([link]) => link.match(/href="(\/assets\/[\w.-]+\.js)"/)?.[1])
  if (preloads.includes(undefined)) throw new Error('Unexpected module preload in the app shell')
  const shell = {}
  for (const path of ['/', '/focal.jpg', '/aperture.svg', script, style, font, ...preloads]) {
    const content = path === '/' ? html : read(path.slice(1))
    shell[path] = 'sha256-' + createHash('sha256').update(content).digest('base64')
  }
  const manifest = JSON.stringify(shell, null, 2)
  const version = createHash('sha256').update(manifest).update(template).digest('hex').slice(0, 20)
  return `const version = '${version}'\nconst shell = ${manifest}\n\n${template}`
}

if (import.meta.main) {
  const worker = buildWorker(file => readFileSync(join('dist', file)))
  writeFileSync('dist/sw.js', worker)
  console.log('Offline shell built for Focal', worker.split("'")[1])
}
