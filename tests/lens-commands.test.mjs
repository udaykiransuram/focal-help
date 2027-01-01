import {test} from 'node:test'
import assert from 'node:assert/strict'
import {commandPolicy} from '../src/remote/useSession.ts'

const camera={host:true, fromPeer:false, connected:true, busy:false, switching:false}
const controller={...camera,host:false}
const incoming={...camera,fromPeer:true}
const immediate=['photo','record','flip',{torch:true}]
const adjustable=[{zoom:1.5},{exposure:0.3},{focus:{x:0.5,y:0.5}}]
const safety=['stop',{torch:false}]

test('an interrupted link cannot queue controller operations or apply remote requests',()=>{
  for(const action of [...immediate,...adjustable,...safety]) {
    assert.equal(commandPolicy(action,controller),'send')
    assert.equal(commandPolicy(action,incoming),'apply')
    for(const endpoint of [controller,incoming]) for(const busy of [false,true]) {
      assert.equal(commandPolicy(action,{...endpoint,connected:false,busy}),'wait')
    }
  }
})

test('only stop recording and light off remain available locally during an interruption',()=>{
  const offline={...camera,connected:false}
  for(const action of [...immediate,...adjustable]) assert.equal(commandPolicy(action,offline),'wait')
  for(const action of safety) assert.equal(commandPolicy(action,offline),'apply')
  assert.equal(commandPolicy('stop',{...offline,busy:true}),'apply')
  assert.equal(commandPolicy({torch:false},{...offline,busy:true}),'queue')
})

test('a busy camera refuses shutter, recording, flip and light-on without replay',()=>{
  for(const endpoint of [camera,incoming]) {
    const busy={...endpoint,busy:true}
    for(const action of immediate) assert.equal(commandPolicy(action,busy),'busy')
    assert.equal(commandPolicy('stop',busy),'apply')
    for(const action of [...adjustable,{torch:false}]) {
      assert.equal(commandPolicy(action,busy),'queue')
      assert.equal(commandPolicy(action,{...busy,switching:true}),'busy')
    }
  }
})
