import {test} from 'node:test'
import assert from 'node:assert/strict'
import {admission} from '../api/_quota.js'
const key = 'a1'.repeat(32)

test('the shared gate receives only an action and server-keyed fingerprints over a bounded query',async()=>{
  const calls=[]
  const connect=()=>({query:async (...args)=>{ calls.push(args); return [{status:200}] }})
  const claim=admission('test-only',key,connect)
  for (const op of ['camera','controller']) {
    assert.equal(await claim(op,'192.0.2.1','room-ID'),200)
  }
  const [text,params,{fetchOptions:options}]=calls[0]
  assert.match(text,/focal_reserve_v1\(\$1, \$2, \$3\)/)
  assert.equal(params[0],'camera')
  assert.equal(params.length,3)
  for(const arg of params.slice(1)) assert.match(arg,/^[0-9a-f]{64}$/)
  assert.equal(options.cache,'no-store')
  assert.equal(options.redirect,'error')
  assert.ok(options.signal instanceof AbortSignal)
  assert.deepEqual(calls[1][1].slice(1),params.slice(1))
  await admission('rotated-db-url',key,connect)('camera','192.0.2.1','room-ID')
  assert.deepEqual(calls[2][1],params)
  assert.doesNotMatch(JSON.stringify(calls),/192\.0\.2|room-ID|test-only/)
})

test('missing configuration, invalid results and driver failure cannot grant admission',async()=>{
  await assert.rejects(admission(undefined)('request','source','room'))
  await assert.rejects(admission('url',undefined)('request','source','room'))
  for(const rows of [[],[{status:true}],[{status:200},{status:429}],[{status:500}],null]){
    await assert.rejects(admission('mock',key,()=>({query:async()=>rows}))('camera','source','room'))
  }
  await assert.rejects(admission('mock',key,()=>{throw Error()})('camera','source','room'))
})

test('only a relay reservation can flag low capacity', async()=>{
  const claim=admission('mock',key,()=>({query:async()=>[{status:200,low:true}]}))
  let warnings=0
  for(const action of ['request','create','camera','controller','answer'])
    await claim(action,'ip','invite',()=>warnings++)
  assert.equal(warnings,2)
})
