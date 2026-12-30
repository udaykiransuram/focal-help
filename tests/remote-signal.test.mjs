import {test} from 'node:test'
import assert from 'node:assert/strict'
import {invite,seal,unseal,signal} from '../src/remote/signal.ts'
import {readPacket} from '../src/remote/protocol.ts'
import {makePairLink,readPairLink} from '../src/remote/pairlink.ts'

test('an invite round-trips a private offer, with a fresh nonce and bound role and room', async () => {
  const link=invite()
  assert.deepEqual(readPairLink(makePairLink(link.room,link.key,'http://localhost:4181')),link)
  const sdp='v=0\r\na=ice-ufrag:sample\r\n'.repeat(4)
  const data=await seal(link,'offer',sdp)
  assert.match(data,/^[a-zA-Z0-9_-]+$/)
  assert.notEqual(data,await seal(link,'offer',sdp))
  assert.equal(await unseal(link,'offer',data),sdp)
  await assert.rejects(unseal(link,'answer',data))
  await assert.rejects(unseal({...link,room:invite().room},'offer',data))
  await assert.rejects(unseal({...link,key:invite().key},'offer',data))
  await assert.rejects(unseal(link,'offer',data.slice(3)))
})

test('pair requests never include an invitation URL, cookies or media', async t => {
  const link=invite()
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'/api/remote')
    assert.equal(opts.method,'POST')
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.referrerPolicy,'no-referrer')
    assert.deepEqual(JSON.parse(opts.body),{op:'join',room:link.room})
    return Response.json({}, {status:410})
  })
  await assert.rejects(signal('join',link.room,{}),/expired/)
})

test('joining retries a transient network or server failure once with the same request', async t => {
  const {room}=invite()
  let fail
  const requests=[]
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    requests.push(JSON.parse(opts.body))
    if(requests.length===1) return fail()
    return Response.json({ok:true,data:'offer'})
  })
  for(fail of [()=>{throw new TypeError('Network lost')},()=>new Response(null,{status:503})]) {
    requests.length=0
    assert.equal((await signal('join',room,{})).data,'offer')
    assert.deepEqual(requests,[{op:'join',room},{op:'join',room}])
  }
})

test('a persistent failure stops after two join attempts and never repeats a write or poll', async t => {
  const {room}=invite()
  let fail
  const request=t.mock.method(globalThis,'fetch',async ()=>fail())
  for(fail of [()=>{throw new TypeError('Offline')},()=>new Response(null,{status:502})]) {
    for(const op of ['join','ice','create','answer','poll','end']) {
      request.mock.resetCalls()
      await assert.rejects(signal(op,room,{}))
      assert.equal(request.mock.callCount(),op==='join'?2:1,op)
    }
  }
})

test('a declined, rate-limited or malformed join response is never retried', async t => {
  const {room}=invite()
  const responses=[400,403,404,409,410,429].map(status=>new Response(null,{status}))
  responses.push(new Response('invalid JSON'),Response.json({ok:false}))
  const request=t.mock.method(globalThis,'fetch',async ()=>responses.shift())
  while(responses.length) {
    request.mock.resetCalls()
    await assert.rejects(signal('join',room,{}))
    assert.equal(request.mock.callCount(),1)
  }
})

test('leaving the page cancels a pending join without retrying', async t => {
  const controller=new AbortController()
  const request=t.mock.method(globalThis,'fetch',async (_,opts)=>{
    controller.abort()
    opts.signal.throwIfAborted()
    return Response.json({ok:true})
  })
  await assert.rejects(signal('join',invite().room,{},controller.signal))
  assert.equal(request.mock.callCount(),1)
})

test('initial pairing writes allow 24 seconds while reads and teardown stay bounded to 9 seconds', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const request=t.mock.method(globalThis,'fetch',(_,opts)=>new Promise((_,reject)=>{
    opts.signal.throwIfAborted()
    opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true})
  }))
  for(const op of ['ice','create','answer','join','poll','end']) {
    const controller=new AbortController()
    const rejected=assert.rejects(signal(op,invite().room,{},controller.signal))
    const attempt=request.mock.calls.at(-1).arguments[1].signal
    t.mock.timers.tick(['ice','create','answer'].includes(op)?23_999:8_999)
    assert.equal(attempt.aborted,false,op)
    t.mock.timers.tick(1)
    assert.equal(attempt.aborted,true,op)
    controller.abort()
    await rejected
  }
})

test('only bounded, typed controls are accepted from a peer', () => {
  for(const action of ['photo','record','stop','flip',{zoom:2}]) {
    assert.deepEqual(readPacket(JSON.stringify({kind:'command',action})),{kind:'command',action})
  }
  for(const v of [undefined,'','{}','null','x'.repeat(800),'{"kind":"verify","code":123456}',
    '{"kind":"command","action":{"zoom":"5"}}','{"kind":"command","action":"startCamera"}',
    '{"kind":"state","info":{"lens":"user","zoom":1}}','{"kind":"upload"}']) assert.equal(readPacket(v),null)
})
