import {test} from 'node:test'
import assert from 'node:assert/strict'
import {allowedPacket,readPacket} from '../src/remote/protocol.ts'

const parse = packet => readPacket(JSON.stringify(packet))
const state = info => parse({kind:'state',info})
const command = action => parse({kind:'command',action})
const legacy = {
  lens:'user', canFlip:true, canRecord:true, recording:false,
  zoom:1, minZoom:1, maxZoom:1, zoomStep:0.1,
}
const exposure = {exposure:0, minExposure:-2, maxExposure:2, exposureStep:1/3}

test('only the camera receives lens operations and each request carries one action', () => {
  for(const action of [
    {zoom:0.5}, {zoom:1000}, {torch:false}, {torch:true},
    {exposure:-32}, {exposure:0}, {exposure:1/3}, {exposure:32},
    {focus:{x:0,y:1}}, {focus:{x:1,y:0}}, {focus:{x:0.523,y:0.45}},
  ]) {
    const packet=command(action)
    assert.deepEqual(packet,{kind:'command',action})
    assert.equal(allowedPacket(packet,true),true)
    assert.equal(allowedPacket(packet,false),false)
    assert.equal(parse({kind:'plan',plan:{count:1,delay:0,...action}})!==null,'zoom' in action)
  }
})

test('malformed, compound and out-of-bounds commands are rejected', () => {
  for(const action of [
    null, [], {}, 'torch', 'focus', {light:true}, {zoom:2,torch:true},
    {torch:true,extra:0}, {exposure:0,focus:{x:0,y:0}}, {zoom:2,['__proto__']:{}},
    ...[0,1,'true',null,{}].map(torch=>({torch})),
    ...[0,-1,1001,'1',null].map(zoom=>({zoom})),
    ...[-32.01,32.01,true,'1',null].map(exposure=>({exposure})),
    ...[null,[],[0,1],{},{x:0},{y:1},{x:0,y:0,z:1}].map(focus=>({focus})),
  ]) assert.equal(command(action),null)
  for(const n of [-0.0001,1.0001,null,false,'0.5']) {
    assert.equal(command({focus:{x:n,y:0.5}}),null)
    assert.equal(command({focus:{x:0.5,y:n}}),null)
  }
  assert.equal(readPacket('{"kind":"command","action":{"exposure":1e500}}'),null)
})

test('legacy cameras, independent controls and a disabled torch all retain their meaning', () => {
  for(const options of [{},{canFocus:false},{canFocus:true},{torch:false},exposure,
    {torch:true,canFocus:true,...exposure}]) {
    const info={...legacy,...options}
    const packet=state({...info,deviceId:'ignored',extra:{command:'photo'},['__proto__']:{zoom:12}})
    assert.deepEqual(packet,{kind:'state',info})
    assert.equal(allowedPacket(packet,false),true)
    assert.equal(allowedPacket(packet,true),false)
  }
})

test('lens state rejects partial exposure ranges and invalid values', () => {
  for(const key of Object.keys(exposure)) {
    const partial={...exposure}
    delete partial[key]
    assert.equal(state({...legacy,...partial}),null)
    assert.equal(state({...legacy,...exposure,[key]:'1'}),null)
  }
  for(const bad of [
    {torch:1},{torch:null},{canFocus:'yes'},{canFocus:0},{zoomStep:0},{zoomStep:1001},
    {minExposure:2},{maxExposure:-3},{minExposure:-33},{maxExposure:33},
    {exposure:-2.1},{exposure:2.1},{exposureStep:0},{exposureStep:-1},{exposureStep:4.1},
  ]) assert.equal(state({...legacy,...exposure,...bad}),null)
})
