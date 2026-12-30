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

test('only bounded, typed controls are accepted from a peer', () => {
  for(const action of ['photo','record','stop','flip',{zoom:2}]) {
    assert.deepEqual(readPacket(JSON.stringify({kind:'command',action})),{kind:'command',action})
  }
  for(const v of [undefined,'','{}','null','x'.repeat(800),'{"kind":"verify","code":123456}',
    '{"kind":"command","action":{"zoom":"5"}}','{"kind":"command","action":"startCamera"}',
    '{"kind":"state","info":{"lens":"user","zoom":1}}','{"kind":"upload"}']) assert.equal(readPacket(v),null)
})
