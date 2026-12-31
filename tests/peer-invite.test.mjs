import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRemoteHandler} from '../api/remote.js'
import {Peer} from '../src/remote/peer.ts'
import {readPairLink} from '../src/remote/pairlink.ts'
import {signal, unseal} from '../src/remote/signal.ts'

const origin = 'http://127.0.0.1:4181'
const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=candidate:1 1 udp 1 192.0.2.1 49160 typ relay\r\n'

// Use the real owner, encrypted invitation, HTTP handler and controller read.
// Only the network, camera transport and remote services are local fixtures.
async function setup(t, fault) {
  let now = Date.now()
  const cancelPoll = fault === 'cancellation during owner verification'
  const pollError = fault === 'a 429 on owner verification' ? 429 :
    fault === 'a 503 on owner verification' ? 503 : 0
  const claims = new Set()
  const cache = new Map()
  if (fault === 'a post-claim storage failure') {
    t.mock.method(cache, 'set', () => { throw Error('Storage offline') }, {times:1})
  }
  const turn = t.mock.fn(async () => [{urls:['turn:relay.invalid']}])
  const handler = createRemoteHandler({
    origin, cache, turn, now:() => now,
    admit(action, ip, room) {
      if (action !== 'create') return 200
      if (fault === 'rate limiting') return 429
      if (claims.has(room)) return 409
      claims.add(room)
      return 200
    },
  })
  const offer = t.mock.fn(() => ({type:'offer', sdp}))
  const closed = t.mock.fn()
  class Connection {
    iceGatheringState = 'complete'
    createOffer = offer
    close = closed
    addTransceiver() { return {sender:{}} }
    createDataChannel() { return {label:'focal-remote-v1', close() {}} }
    setConfiguration() {}
    setLocalDescription(desc) { this.localDescription = desc }
  }
  for (const [name,value] of Object.entries({window:globalThis,location:new URL(origin),RTCPeerConnection:Connection})) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {value, configurable:true})
    t.after(() => old ? Object.defineProperty(globalThis,name,old) : Reflect.deleteProperty(globalThis,name))
  }

  const published = Promise.withResolvers()
  const ready = t.mock.fn(url => published.resolve(readPairLink(url)))
  const ended = t.mock.fn()
  const recovering = t.mock.fn()
  const peer = new Peer(null, {ready, ended, recovering})
  const requests = []
  const cleanup = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    requests.push(body)
    const first = body.op === 'create' && requests.filter(r => r.op === 'create').length === 1
    if (first && fault === 'cancellation') peer.close()
    options.signal.throwIfAborted()
    if ((first && fault === 'a lost request') || (body.op === 'create' && fault === 'repeated request loss'))
      throw new TypeError('Connection reset')
    if (body.op === 'poll' && pollError) return Response.json({ok:false}, {status:pollError})
    const req = {method:options.method, url, body, headers:{
      host:location.host, origin, 'sec-fetch-site':'same-origin', 'content-type':'application/json',
    }}
    const res = {setHeader() {}, end(text) { this.body = text }}
    const sent = handler(req, res)
    if (body.op === 'end') cleanup.push(sent)
    if (body.op === 'poll' && cancelPoll) peer.close()
    await sent
    options.signal.throwIfAborted()
    if (first && res.statusCode === 200) {
      if (fault === 'truncated') return new Response('{"ok":')
      if (fault === 'expiry') now += 120_000
      if (fault === 'lost' || fault === 'expiry' || cancelPoll || pollError) throw new TypeError('Reply lost')
    }
    return new Response(res.body, {status:res.statusCode})
  })

  const running = peer.start()
  let link
  try {
    link = await Promise.race([published.promise, running])
    if (link) {
      const joined = await signal('join', link.room, {})
      assert.equal(await unseal(link, 'offer', joined.data), sdp)
      assert.ok(!JSON.stringify(requests).includes(link.key))
    }
  } finally {
    peer.close()
    await running
    await Promise.all(cleanup)
  }
  const ops = op => requests.filter(r => r.op === op)
  assert.equal(ops('ice').length, 1)
  assert.equal(turn.mock.callCount(), 1)
  assert.equal(offer.mock.callCount(), 1)
  assert.equal(closed.mock.callCount(), 1)
  assert.equal(ready.mock.callCount(), link ? 1 : 0)
  assert.equal(recovering.mock.callCount(), ops('poll').length ? 1 : 0)
  assert.equal(ended.mock.callCount(), link || fault === 'cancellation' || cancelPoll ? 0 : 1)
  return {link, claims, creates:ops('create'), polls:ops('poll'), ends:ops('end')}
}

for (const [fault, count] of [['a lost request',1], ['a post-claim storage failure',2]]) {
  test(`the camera starts one fresh invitation after ${fault} without a second TURN credential`, async t => {
    const {link, claims, creates, polls, ends} = await setup(t, fault)
    assert.ok(link)
    assert.equal(creates.length, 2)
    const [first, second] = creates
    assert.deepEqual(polls, [{op:'poll', room:first.room, owner:first.owner}])
    assert.equal(claims.size, count)
    assert.equal(link.room, second.room)
    assert.notEqual(second.room, first.room)
    assert.notEqual(second.owner, first.owner)
    assert.notEqual(second.data, first.data)
    // The replacement key cannot open the abandoned offer, even in its original room.
    await assert.rejects(unseal({...link, room:first.room}, 'offer', first.data))
    assert.deepEqual(ends, creates.map(({room,owner}) => ({op:'end',room,owner})))
  })
}

for (const fault of ['lost', 'truncated']) {
  test(`a committed offer with a ${fault} response is recovered by its owner without rewriting it`, async t => {
    const {link, claims, creates, polls} = await setup(t, fault)
    assert.ok(link)
    assert.equal(creates.length, 1)
    assert.equal(claims.size, 1)
    assert.equal(link.room, creates[0].room)
    assert.deepEqual(polls, [{op:'poll', room:link.room, owner:creates[0].owner}])
  })
}

for (const [fault, writes, reads] of [
  ['cancellation',1,0], ['rate limiting',1,0], ['expiry',1,1], ['repeated request loss',2,1],
  ['cancellation during owner verification',1,1],
  ['a 429 on owner verification',1,1], ['a 503 on owner verification',1,1],
]) {
  test(`invitation recovery stops without publishing a QR after ${fault}`, async t => {
    const {link, creates, polls} = await setup(t, fault)
    assert.ok(!link)
    assert.equal(creates.length, writes)
    assert.equal(polls.length, reads)
  })
}
