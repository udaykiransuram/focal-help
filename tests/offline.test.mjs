import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { buildWorker } from '../scripts/build-offline.mjs'

const origin = 'https://focal.test'
const files = {
  'index.html': '<script src="/assets/index-a1.js"></script><link href="/assets/index-b2.css">',
  'assets/index-a1.js': 'entry',
  'assets/index-b2.css': 'url(/assets/inter-latin-wght-normal-c3.woff2)',
  'assets/inter-latin-wght-normal-c3.woff2': 'font',
  'focal.jpg': 'camera',
  'aperture.svg': 'icon',
  'assets/Assistant-xyz.js': 'online only',
}

function runWorker(network = async () => { throw new Error('Offline') }) {
  const handlers = {}
  const installed = []
  const deleted = []
  const cache = {
    addAll(requests) { installed.push(...requests) },
    match(path) { return installed.some(req => new URL(req.url).pathname === path) ? 'saved ' + path : undefined },
  }
  let current
  const caches = {
    async open(name) { current = name; return cache },
    async keys() { return [current, 'focal-help-shell-old', 'another-site'] },
    async delete(name) { deleted.push(name) },
  }
  const self = {
    location: { origin },
    clients: { claim() {} },
    addEventListener(type, handle) { handlers[type] = handle },
  }
  runInNewContext(buildWorker(path => files[path]), { self, caches, URL, Request, AbortSignal, fetch: network })
  function dispatch(type, request) {
    let result
    function capture(promise) { result = promise }
    handlers[type]({ request, respondWith: capture, waitUntil: capture })
    return result
  }
  function visit(path, options = {}) {
    return dispatch('fetch', {
      method: 'GET', mode: 'navigate', headers: new Headers(), url: new URL(path, origin).href, ...options,
    })
  }
  return { installed, deleted, dispatch, visit }
}

test('a release precaches only public guide assets and retires only its older caches', async () => {
  const { dispatch, installed, deleted } = runWorker()
  await dispatch('install')
  assert.deepEqual(installed.map(req => new URL(req.url).pathname), [
    '/', '/focal.jpg', '/aperture.svg', '/assets/index-a1.js', '/assets/index-b2.css',
    '/assets/inter-latin-wght-normal-c3.woff2',
  ])
  for (const req of installed) {
    assert.equal(req.credentials, 'omit')
    assert.equal(req.cache, 'reload')
    assert.equal(req.redirect, 'error')
    assert.match(req.integrity, /^sha256-/)
  }
  await dispatch('activate')
  assert.deepEqual(deleted, ['focal-help-shell-old'])
})

test('changing a public image creates a new release, changing the assistant alone does not', () => {
  const version = edit => buildWorker(path => ({ ...files, ...edit })[path]).split('\n')[0]
  assert.notEqual(version({ 'focal.jpg': 'new' }), version({}))
  assert.equal(version({ 'assets/Assistant-xyz.js': 'new' }), version({}))
  assert.throws(() => buildWorker(() => ''), /entry files/)
})

test('navigation tries the network first, then falls back offline without caching live responses', async () => {
  let online = true
  const { dispatch, visit } = runWorker(async () => {
    if (online) return new Response('new release')
    throw new Error('Offline')
  })
  await dispatch('install')
  assert.equal(await (await visit('/')).text(), 'new release')
  online = false
  assert.equal(await visit('/#troubleshoot'), 'saved /')
  assert.equal(await visit('/assets/index-a1.js', { mode: 'cors' }), 'saved /assets/index-a1.js')
})

test('the worker ignores sign-in, provider, AI, private and unknown requests', () => {
  const { visit } = runWorker()
  for (const path of ['/?code=temporary', '/callback', '/assets/Assistant-xyz.js', '/focal.jpg?x=1',
    'https://external.test/', 'https://external.test/assets/index-a1.js']) {
    assert.equal(visit(path), undefined, path)
  }
  assert.equal(visit('/', { method: 'POST' }), undefined)
  assert.equal(visit('/', { mode: 'cors' }), undefined)
  assert.equal(visit('/', { headers: new Headers({ Authorization: 'test' }) }), undefined)
})
test('the offline shell follows local ESM preloads without caching deferred AI chunks', () => {
  const html = files['index.html'] + '<link rel="modulepreload" crossorigin href="/assets/shared-ab.js">'
  const entry = {'index.html': html, 'assets/shared-ab.js': 'shared code'}
  const worker = buildWorker(file => ({...files, ...entry})[file])
  assert.match(worker, /shared-ab\.js/)
  assert.doesNotMatch(worker, /Assistant-xyz/)
  assert.throws(() => buildWorker(file => file === 'index.html' ? html.replace(
    '/assets/shared-ab.js', 'https://example.com/assets/shared-ab.js') : files[file]), /preload/)
})
