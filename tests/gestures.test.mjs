import {test} from 'node:test'
import assert from 'node:assert/strict'
import {focusPoint,ViewfinderInput} from '../src/remote/gestures.ts'

const landscape={videoWidth:1600,videoHeight:900}
const portrait={videoWidth:900,videoHeight:1600}
const box={width:320,height:320}
const lens={zoom:1.5,minZoom:1,maxZoom:3,zoomStep:.25}
const point=(x,y=100)=>({x,y})

test('tap coordinates align to visible pixels through rotation and reject black bars',()=>{
  assert.deepEqual(focusPoint(point(80,205),box,landscape),point(.25,.75))
  assert.deepEqual(focusPoint(point(205,80),box,portrait),point(.75,.25))
  assert.deepEqual(focusPoint(point(0,70),box,landscape),point(0,0))
  assert.deepEqual(focusPoint(point(250,320),box,portrait),point(1,1))
  assert.equal(focusPoint(point(80,69),box,landscape),undefined)
  assert.equal(focusPoint(point(251,80),box,portrait),undefined)
  assert.equal(focusPoint(point(0),box,{videoWidth:0,videoHeight:0}),undefined)
  assert.equal(focusPoint(point(NaN),box,portrait),undefined)
})

test('a short tap focuses but a hold, drag back or cancelled gesture cannot',()=>{
  const input=new ViewfinderInput()
  input.down(1,point(0),0,lens)
  assert.equal(input.up(1,point(3),90).focus,true)
  input.down(1,point(40),200,lens)
  assert.equal(input.up(1,point(40),800).focus,false)
  input.down(1,point(0),900,lens)
  input.move(1,point(40),910)
  assert.equal(input.up(1,point(0),960).focus,false)
  input.down(1,point(30),1000,lens)
  input.cancel(1)
  assert.equal(input.up(1,point(30),1010),undefined)
})

test('pinch clamps to the lens, rounds to its step, limits commands and flushes on release',()=>{
  const input=new ViewfinderInput()
  input.down(1,point(10),0,lens)
  input.down(2,point(110),5,lens)
  assert.equal(input.move(2,point(111),10),undefined)
  assert.equal(input.move(2,point(175),20),2.5)
  assert.equal(input.move(2,point(200),40),undefined)
  assert.equal(input.move(2,point(400),90),3)
  assert.equal(input.move(2,point(500),170),undefined)
  assert.equal(input.move(2,point(30),180),1)
  assert.deepEqual(input.up(2,point(110),190),{zoom:1.5,focus:false})
  assert.deepEqual(input.up(1,point(10),200),{zoom:undefined,focus:false})
})

test('a second contact always suppresses focus even without zoom or after cancellation',()=>{
  for(const cam of [lens,{...lens,maxZoom:1,zoom:1}]) {
    const input=new ViewfinderInput()
    input.down(1,point(10),0,cam)
    input.down(2,point(110),5,cam)
    assert.deepEqual(input.up(2,point(110),10),{zoom:undefined,focus:false})
    assert.equal(input.up(1,point(10),20).focus,false)
    input.down(1,point(10),30,cam)
    input.down(2,point(110),40,cam)
    input.cancel()
    assert.equal(input.move(1,point(80),60),undefined)
    assert.equal(input.up(2,point(110),80),undefined)
    assert.equal(input.up(1,point(10),90),undefined)
  }
})
