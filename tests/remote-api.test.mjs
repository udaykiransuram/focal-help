import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {Readable} from 'node:stream'
import {createRemoteHandler} from '../api/remote.js'

const origin = 'http://127.0.0.1:4181'
const bytes = n => randomBytes(n).toString('base64url')
const room = bytes(16)
const owner = bytes(32)
const create = {op:'create', room, owner, data:bytes(1024)}
const join = {op:'join', room}
const answer = {op:'answer', room, data:bytes(1500)}
const poll = {op:'poll', room, owner}
const end = {op:'end', room, owner}

function relay() {
  let time = 120_000
  const entries = new Map()
  // Deliberately ignore TTLs to test the absolute expiry even after stale reads.
  const cache = {
    get(key) { return entries.get(key)?.value },
    set(key, value, options) { entries.set(key, {value, options}) },
    delete(key) { entries.delete(key) },
  }
  const make = () => createRemoteHandler({origin, cache, now:() => time})
  const handler = make()
  async function post(body, {method = 'POST', url = '/api/remote', headers, stream, server = handler} = {}) {
    const req = stream ? Readable.from(stream) : {body}
    Object.assign(req, {method, url, headers:{
      origin, host:'127.0.0.1:4181', 'content-type':'application/json',
      'sec-fetch-site':'same-origin', 'x-real-ip':'192.0.2.1', ...headers,
    }})
    const res = {
      setHeader(key, value) { this[key] = value },
      end(data) { this.result = JSON.parse(data) },
    }
    await server(req, res)
    assert.match(res['Cache-Control'], /no-store/)
    assert.equal(res['Access-Control-Allow-Origin'], undefined)
    if (res.statusCode === 200) return res.result
    assert.deepEqual(res.result, {ok:false})
    return res.statusCode
  }
  return {post, entries, cache, make, advance(ms) { time += ms }}
}

test('two instances share only an opaque offer and answer, never a raw owner credential', async () => {
  const {post, make, advance, entries} = relay()
  const remote = {server:make()}
  assert.equal(await post(join), 404)
  assert.deepEqual(await post(create), {ok:true})
  assert.deepEqual(await post(poll), {ok:true, data:null})
  assert.equal(await post({...poll, owner:bytes(32)}), 404)
  assert.equal(await post({...end, owner:bytes(32)}), 404)
  advance(55_250)
  assert.deepEqual(await post(join, remote), {ok:true, data:create.data, remainingMs:64_750})
  assert.deepEqual(await post(answer, remote), {ok:true})
  assert.deepEqual(await post(poll), {ok:true, data:answer.data})
  assert.equal(await post(join), 409)
  assert.equal(await post({...answer, data:bytes(96)}), 409)
  assert.equal(await post(create), 409)
  const stored = JSON.stringify([...entries])
  for (const privateValue of ['192.0.2.1', room, owner]) assert.ok(!stored.includes(privateValue))
  const options = [...entries.values()].map(row => row.options)
  assert.ok(options.every(item => item.name === ''))
  assert.deepEqual(options.map(item => item.ttl), [60, 120, 65])
  assert.deepEqual(await post(end), {ok:true})
  for (const op of [poll, join, answer]) assert.equal(await post(op, remote), 404)
  assert.equal(await post(create, remote), 409)
  assert.equal(JSON.stringify([...entries]).includes(answer.data), false)
  assert.equal(JSON.stringify([...entries]).includes(create.data), false)
})

test('no polling, stale entry or late answer can extend the two-minute window', async () => {
  const {post, advance} = relay()
  await post(create)
  advance(119_999)
  assert.equal((await post(join)).remainingMs, 1)
  assert.deepEqual(await post(answer), {ok:true})
  advance(1)
  for (const op of [join, answer, poll, end]) assert.equal(await post(op), 410)
})

test('the first simultaneous answer wins within an instance', async () => {
  const {post} = relay()
  await post(create)
  const other = {...answer, data:bytes(240)}
  assert.deepEqual(await Promise.all([post(answer), post(other)]), [{ok:true}, 409])
  assert.equal((await post(poll)).data, answer.data)
})

test('rejects foreign callers, queries, malformed or oversized data and unexpected fields', async () => {
  const {post, entries} = relay()
  assert.equal(await post(create, {method:'GET'}), 405)
  assert.equal(await post(create, {url:'/api/remote?secret=hidden'}), 400)
  for (const headers of [{origin:'https://example.org'}, {host:'evil.test'}, {'sec-fetch-site':'cross-site'}, {origin:undefined}]) {
    assert.equal(await post(create, {headers}), 403)
  }
  assert.equal(await post(create, {headers:{'content-type':'text/plain'}}), 415)
  assert.equal(await post(create, {headers:{'content-length':'50000'}}), 413)
  assert.equal(await post(null, {stream:[Buffer.alloc(32000), Buffer.alloc(32000)]}), 413)
  assert.equal(await post('{bad JSON'), 400)
  for (const invalid of [null, [], {op:'constructor'}, {op:'__proto__'}, {...create, owner:room},
    {...create, key:owner}, {...join, owner}, {...poll, room:room + '='}, {...join, room:'!'.repeat(22)},
    {...answer, data:'v=0\r\n'}, {...answer, data:bytes(36_001)}, {...answer, data:[answer.data]}]) {
    assert.equal(await post(invalid), 400)
  }
  assert.equal(entries.size, 0)
  const json = Buffer.from(JSON.stringify(create))
  assert.deepEqual(await post(null, {stream:[json.subarray(0, 50), json.subarray(50)]}), {ok:true})
  assert.equal((await post(Buffer.from(JSON.stringify(join)))).data, create.data)
})

test('a lost cache write or outage returns a generic 503 with no invitation', async () => {
  const {post, cache} = relay()
  const original = cache.set
  cache.set = () => {}
  assert.equal(await post(create), 503)
  cache.set = original
  assert.deepEqual(await post(create), {ok:true})
  cache.get = () => { throw new Error('private backend details') }
  assert.equal(await post(poll), 503)
})

test('the create cap spans instances and expires at the next minute', async () => {
  const {post, make, advance} = relay()
  for (let i = 0; i < 24; i++) assert.deepEqual(await post({...create, room:bytes(16)}), {ok:true})
  assert.equal(await post(create, {server:make()}), 429)
  assert.deepEqual(await post({...create, room:bytes(16)}, {headers:{'x-real-ip':'192.0.2.2'}}), {ok:true})
  advance(60_000)
  assert.deepEqual(await post(create), {ok:true})
})
