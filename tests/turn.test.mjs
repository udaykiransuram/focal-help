import {test} from 'node:test'
import assert from 'node:assert/strict'
import {cloudflareTurn} from '../api/_turn.js'

const keyId = '1'.repeat(32)
const secret = 'test-only-secret'
const tls = 'turns:turn.cloudflare.com:443?transport=tcp'
const udp = 'turn:turn.cloudflare.com:3478?transport=udp'
const credentials = {username:'one-use',credential:'temporary'}

test('Cloudflare receives server-side authorization and the client receives only temporary credentials on allowed endpoints', async () => {
  const request = async (url, opts) => {
    assert.equal(url,'https://rtc.live.cloudflare.com/v1/turn/keys/'+keyId+'/credentials/generate-ice-servers')
    assert.equal(opts.headers.Authorization,'Bearer '+secret)
    assert.equal(opts.redirect,'error')
    assert.equal(opts.method,'POST')
    assert.equal(opts.cache,'no-store')
    assert.deepEqual(JSON.parse(opts.body),{ttl:2100})
    return Response.json({iceServers:[
      {urls:['stun:stun.cloudflare.com:3478']},
      {urls:['turn:example.org:3478',tls,udp,udp,'turn:turn.cloudflare.com:53?transport=udp'],...credentials,extra:secret},
    ]},{status:201})
  }
  assert.deepEqual(await cloudflareTurn({keyId,secret,request})(),[{urls:[tls,udp],...credentials}])
})

test('TURN provider errors, secret reflection and malformed credentials are rejected', async () => {
  assert.equal(cloudflareTurn({keyId}),null)
  assert.equal(cloudflareTurn({secret}),null)
  for (const body of [{}, {iceServers:[]}, {iceServers:[{urls:[tls]}]}, {iceServers:[{...credentials,credential:secret,urls:[tls]}]},
      {iceServers:[{...credentials,urls:['turn:untrusted.invalid:443']}]}]) {
    await assert.rejects(cloudflareTurn({keyId,secret,request:async()=>Response.json(body)}),/No supported/)
  }
  await assert.rejects(cloudflareTurn({keyId,secret,request:async()=>new Response('private',{status:403})}),/unavailable/)
  await assert.rejects(cloudflareTurn({keyId:'bad/key',secret,request:async()=>assert.fail()}),/configuration/)
})
