import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Peer} from '../src/remote/peer.ts'

function cameraPeer(t) {
  const sent = []
  const channel = {
    label:'focal-remote-v1', readyState:'open', bufferedAmount:0,
    send(data) { sent.push(JSON.parse(data)) },
    close: t.mock.fn(() => {
      channel.readyState = 'closed'
      channel.onclose()
    }),
  }
  const closed = t.mock.fn()
  class Connection {
    connectionState = 'connected'
    iceConnectionState = 'connected'
    addTransceiver() { return {sender:{getParameters:()=>({}), replaceTrack:async()=>{}}} }
    createDataChannel(label) { return label===channel.label ? channel : {close(){}} }
    async getStats() { return new Map() }
    close() {
      closed()
      this.connectionState = 'closed'
      this.onconnectionstatechange()
    }
  }
  const globals = {window:globalThis, location:{hostname:'localhost'}, RTCPeerConnection:Connection}
  for (const [name,value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(() => previous ? Object.defineProperty(globalThis,name,previous) : Reflect.deleteProperty(globalThis,name))
  }
  // Session cleanup calls close again when the peer reports a disconnect.
  const ended = t.mock.fn(() => peer.close())
  const noop = () => {}
  const peer = new Peer(null,{ended,verify:noop,live:noop,transfer:noop,connection:noop,receive:noop})
  return {peer,channel,sent,closed,ended}
}

test('a remote end closes immediately without echoing to the departing controller', t => {
  const {channel,sent,closed,ended} = cameraPeer(t)
  // WebKit can still report "open" after the other side has stopped receiving.
  channel.onmessage({data:'{"kind":"end"}'})
  assert.deepEqual(sent,[])
  assert.equal(channel.close.mock.callCount(),1)
  assert.equal(closed.mock.callCount(),1)
  assert.equal(ended.mock.callCount(),1)
})

test('the owner still sends exactly one end when closing locally', t => {
  const {peer,channel,sent,closed,ended} = cameraPeer(t)
  peer.close()
  peer.close()
  assert.deepEqual(sent,[{kind:'end'}])
  assert.equal(channel.close.mock.callCount(),1)
  assert.equal(closed.mock.callCount(),1)
  assert.equal(ended.mock.callCount(),0)
})

async function approvedCamera(t, legacy=false) {
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:100_000})
  t.mock.method(performance,'now',()=>Date.now())
  const fixture = cameraPeer(t)
  const {peer,channel,sent} = fixture
  t.after(()=>peer.close())
  const receive = packet => channel.onmessage({data:JSON.stringify(packet)})
  channel.onopen()
  const {code} = sent.find(p=>p.kind==='verify')
  await peer.approve(code,{readyState:'live'})
  assert.equal(peer.connected(),true)
  receive(legacy ? {kind:'studio'} : {kind:'studio',shotCheck:true})
  sent.length = 0
  return {...fixture,receive}
}

async function stillWaiting(promise) {
  const pending = Symbol()
  const result = await Promise.race([promise,new Promise(resolve=>setImmediate(resolve,pending))])
  assert.equal(result,pending)
}

test('only the matching fresh controller reply can release each shutter', async t => {
  const {peer,sent,receive} = await approvedCamera(t)
  const {signal} = new AbortController()
  const first = peer.confirmShot(signal)
  const {kind,id} = sent.at(-1)
  assert.equal(kind,'check-shot')
  assert.ok(Number.isSafeInteger(id))
  receive({kind:'shot-ready',id:id===1?2:1})
  await stillWaiting(first)
  receive({kind:'shot-ready',id})
  assert.equal(await first,true)

  const next = peer.confirmShot(signal)
  const secondId = sent.at(-1).id
  assert.notEqual(secondId,id)
  receive({kind:'shot-ready',id})
  await stillWaiting(next)
  receive({kind:'shot-ready',id:secondId})
  assert.equal(await next,true)
})

test('an open channel and a heartbeat cannot authorize a timed shot after 1500 ms', async t => {
  const {peer,receive} = await approvedCamera(t)
  const shot = peer.confirmShot(new AbortController().signal)
  t.mock.timers.tick(1499)
  receive({kind:'heartbeat'})
  await stillWaiting(shot)
  t.mock.timers.tick(1)
  assert.equal(await shot,false)
  assert.equal(peer.connected(),true)
})

test('cancellation and session close immediately reject pending exposures', async t => {
  const {peer,sent,receive} = await approvedCamera(t)
  const action = new AbortController()
  const first = peer.confirmShot(action.signal)
  const id = sent.at(-1).id
  action.abort()
  assert.equal(await first,false)
  const second = peer.confirmShot(new AbortController().signal)
  receive({kind:'shot-ready',id})
  await stillWaiting(second)
  peer.close()
  assert.equal(await second,false)
})

test('a modern peer sends one-second heartbeats and expires within nine silent seconds', async t => {
  const {peer,sent,receive,ended} = await approvedCamera(t)
  t.mock.timers.tick(1000)
  assert.equal(sent.filter(p=>p.kind==='heartbeat').length,1)
  t.mock.timers.tick(5000)
  receive({kind:'heartbeat'})
  t.mock.timers.tick(6000)
  assert.equal(peer.connected(),true)
  t.mock.timers.tick(3000)
  assert.equal(peer.connected(),false)
  assert.equal(ended.mock.callCount(),1)
})

test('a legacy controller keeps fifteen seconds of grace before the next heartbeat check', async t => {
  const {peer,ended,sent} = await approvedCamera(t,true)
  assert.equal(peer.supportsShotCheck(),false)
  assert.equal(await peer.confirmShot(new AbortController().signal),false)
  assert.deepEqual(sent,[])
  t.mock.timers.tick(14_999)
  assert.equal(peer.connected(),true)
  t.mock.timers.tick(1001)
  assert.equal(peer.connected(),false)
  assert.equal(ended.mock.callCount(),1)
})

test('a late confirmation cannot release a shot even if the timeout task was delayed', async t => {
  const {peer,sent,receive} = await approvedCamera(t)
  const shot = peer.confirmShot(new AbortController().signal)
  const {id} = sent.at(-1)
  t.mock.timers.setTime(Date.now()+1600)
  receive({kind:'shot-ready',id})
  assert.equal(await shot,false)
})
