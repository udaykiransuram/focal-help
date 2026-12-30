import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {LOCAL_CONNECT_SOURCES} from '@tensorpass/aiconnect/local-connection'
import handler from '../api/client-error.js'
import {pageKind, startMonitoring, reportFailure, setOptOut} from '../src/monitoring.ts'

const origin = 'https://focal-help.vercel.app'

test('page measurements only use broad screen names, skipping account handoffs and arbitrary fragments', () => {
  assert.equal(pageKind(''), '/')
  assert.equal(pageKind('#guide/pair'), '/guide')
  assert.equal(pageKind('#troubleshoot'), '/troubleshoot')
  assert.equal(pageKind('#troubleshoot/reconnect'), '/troubleshoot')
  for (const hash of ['#tensorpass-bind=temp', '#aiconnect-draft=question', '#secret', '#remote', '#remote/join/room/key', '#guide/pair?q=test']) {
    assert.equal(pageKind(hash), null)
  }
})

test('runtime logs only accept known error categories with empty same-origin posts', t => {
  const log = t.mock.method(console, 'error', () => {})
  const probe = t.mock.method(console, 'info', () => {})
  function send({method = 'POST', url = '/api/client-error', ...extra} = {}) {
    const headers = {origin, 'sec-fetch-site':'same-origin', 'x-focal-error':'assistant', 'content-length':'0', ...extra}
    const response = {
      setHeader(key, value) { this[key] = value },
      status(value) { this.code = value; return this },
      end() { return this.code },
    }
    const status = handler({method, headers, url}, response)
    assert.equal(response['Cache-Control'], 'no-store')
    return status
  }
  assert.equal(send({method: 'GET'}), 405)
  assert.equal(send({origin:'https://example.com'}), 403)
  assert.equal(send({'sec-fetch-site':'cross-site'}), 403)
  assert.equal(send({'x-focal-error':'a user question'}), 400)
  assert.equal(send({'content-length':'11'}), 400)
  assert.equal(send({'transfer-encoding':'chunked'}), 400)
  assert.equal(send({url:'/api/client-error?code=private'}), 400)
  assert.equal(send({'x-focal-error':'monitor',origin:'https://example.com'}), 403)
  assert.equal(send({'x-focal-error':'monitor','content-length':'5'}), 400)
  assert.equal(probe.mock.callCount(), 0)
  assert.equal(send({'x-focal-error':'monitor'}), 204)
  assert.deepEqual(probe.mock.calls[0].arguments, ['Focal monitoring check'])
  assert.equal(log.mock.callCount(), 0)
  assert.equal(send(), 204)
  assert.deepEqual(log.mock.calls[0].arguments, ['Focal client error','assistant'])
})

test('production headers allow the SDK transports, restrict script sources and revalidate worker updates', () => {
  const {headers} = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)))
  const get = (source, key) => headers.find(h => h.source === source).headers.find(h => h.key === key).value
  const directives = get('/(.*)', 'Content-Security-Policy').split('; ')
  assert.ok(directives.includes("script-src 'self'"))
  assert.ok(directives.includes("frame-ancestors 'none'"))
  assert.ok(directives.includes("media-src 'self' blob:"))
  assert.match(get('/(.*)', 'Permissions-Policy'), /^camera=\(self\), microphone=\(\)/)
  assert.ok(directives.includes("object-src 'none'"))
  assert.deepEqual(directives.find(d => d.startsWith('connect-src')).split(' ').slice(1),
    ["'self'",'https://openrouter.ai','https://plan.tensorpass.app', ...LOCAL_CONNECT_SOURCES])
  assert.equal(get('/(.*)','Referrer-Policy'),'no-referrer')
  assert.match(get('/sw.js','Cache-Control'), /must-revalidate/)
})
test('opt-out, callback suppression, clean analytics paths and deduplicated error reports', t => {
  const events = new EventTarget()
  const storage = new Map()
  const scripts = []
  const requests = []
  const globals = {
    window:events,
    location:{origin, hash:'', search:'?code=private'},
    localStorage:{
      getItem: key => storage.get(key), setItem:(key,v) => storage.set(key,v), removeItem:key => storage.delete(key),
    },
    navigator:{onLine:true},
    document:{
      head:{querySelector:()=>null,appendChild:el=>scripts.push(el)}, createElement:()=>({dataset:{}}),
    },
    fetch:async (...args)=>requests.push(args),
  }
  for (const [key,value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>before ? Object.defineProperty(globalThis,key,before) : delete globalThis[key])
  }
  startMonitoring()
  location.search = ''
  navigator.globalPrivacyControl = true
  startMonitoring()
  navigator.globalPrivacyControl = false
  location.hash = '#aiconnect-draft=example'
  startMonitoring()
  assert.equal(scripts.length,0)
  location.hash = '#guide/pair'
  startMonitoring()
  assert.equal(scripts.length,1)
  assert.equal(scripts[0].dataset.disableAutoTrack,'1')
  const filter = events.vaq.find(([kind])=>kind==='beforeSend')[1]
  const view = {type:'pageview',url:origin+'/?s=private#guide/pair'}
  assert.deepEqual(filter(view),{type:'pageview',url:origin+'/guide'})
  assert.equal(filter({type:'event',url:origin}), null)
  events.dispatchEvent(new Event('error'))
  events.dispatchEvent(new Event('error'))
  assert.equal(requests.length,1)
  assert.equal(requests[0][0],'/api/client-error')
  assert.deepEqual(requests[0][1].headers,{'X-Focal-Error':'script'})
  assert.equal(requests[0][1].body,undefined)
  assert.equal(requests[0][1].credentials,'omit')
  assert.equal(requests[0][1].referrerPolicy,'no-referrer')
  setOptOut(true)
  reportFailure('connection')
  assert.equal(requests.length,1)
  assert.equal(filter(view),null)
})
