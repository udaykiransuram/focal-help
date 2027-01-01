import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Camera} from '../src/remote/media.ts'
import {lensControls, snap} from '../src/remote/adjustments.ts'

const capabilities = {
  zoom:{min:1,max:4,step:0.25}, torch:true,
  exposureCompensation:{min:-2,max:2,step:0.5},
  focusMode:['continuous','single-shot'],
}
const initial = {zoom:1,torch:false,exposureCompensation:0,pointsOfInterest:[],focusMode:'continuous'}

function fixture(t) {
  const states=[], errors=[], tracks=[], requests=[]
  const video={play:async()=>{}}
  const devices={
    enumerateDevices:async()=>[{kind:'videoinput'},{kind:'videoinput'}],
    async getUserMedia({video}) {
      const front=video.facingMode.exact==='user'
      const track=new EventTarget()
      const settings=front ? {zoom:1,facingMode:'user'} : {...initial,facingMode:'environment'}
      Object.assign(track,{
        settings, readyState:'live',
        getSettings:()=>({...settings}),
        getCapabilities:()=>front ? {zoom:capabilities.zoom} : {...capabilities},
        async applyConstraints({advanced:[change]}) {
          requests.push(change)
          Object.assign(settings,change)
        },
        stop() {this.readyState='ended'},
      })
      tracks.push(track)
      return {getTracks:()=>[track],getVideoTracks:()=>[track]}
    },
  }
  for (const [name,value] of Object.entries({navigator:{mediaDevices:devices},document:{hidden:false}})) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{value,configurable:true})
    t.after(()=>previous ? Object.defineProperty(globalThis,name,previous) : Reflect.deleteProperty(globalThis,name))
  }
  const ended=t.mock.fn()
  const camera=new Camera(video,{
    state:state=>states.push(state), error:message=>errors.push(message),
    ended, track:async()=>{}, shot:()=>assert.fail('Unexpected capture'),
  })
  t.after(()=>camera.close())
  return {camera,states,errors,tracks,devices,requests,ended,video}
}

test('only adjustable and verifiable controls are advertised', () => {
  assert.deepEqual(lensControls(capabilities,initial),{
    minZoom:1,maxZoom:4,zoom:1,zoomStep:0.25,
    canFocus:true, torch:false,
    minExposure:-2,maxExposure:2,exposureStep:0.5,exposure:0,
  })
  const absent=lensControls(capabilities,{})
  assert.equal(absent.torch,undefined)
  assert.equal(absent.canFocus,undefined)
  assert.equal(absent.exposure,undefined)
  assert.equal(lensControls({torch:[false,true]},initial).torch,false)
  assert.equal(lensControls({torch:[true]},initial).torch,undefined)
  assert.equal(lensControls({focusMode:['manual']},initial).canFocus,undefined)
  assert.equal(lensControls(capabilities,{...initial,focusMode:'manual'}).canFocus,undefined)
  for (const range of [{min:0,max:0},{min:-99,max:99},{min:-1,max:1,step:5},{min:-1,max:1,step:NaN}]) {
    assert.equal(lensControls({exposureCompensation:range},initial).exposure,undefined)
  }
  assert.equal(snap(1.17,1,4,0.25),1.25)
})

test('each adjustment retains the active lens settings and snaps to the native range', async t => {
  const {camera,states,requests,tracks}=fixture(t)
  await camera.start()
  assert.equal(await camera.zoom(1.8),true)
  assert.equal(await camera.torch(true),true)
  assert.equal(await camera.focus(0.2,0.88),true)
  assert.equal(await camera.exposure(-1.1),true)
  assert.deepEqual(requests.at(-1),{
    zoom:1.75,torch:true,exposureCompensation:-1,pointsOfInterest:[{x:0.2,y:0.88}],focusMode:'continuous',
  })
  assert.equal(states.at(-1).exposure,-1)
  assert.equal(states.at(-1).torch,true)
  assert.equal(await camera.exposure(3),true)
  assert.equal(states.at(-1).exposure,2)
  assert.equal(await camera.torch(false),true)
  assert.equal(states.at(-1).torch,false)
  tracks[0].settings.torch=true
  await camera.zoom(2)
  assert.equal(states.at(-1).torch,true)
  tracks[0].settings.torch=false
  await camera.zoom(3)
  assert.equal(requests.at(-1).torch,false)
})

test('invalid points, invalid values and controls absent on a new lens never touch hardware', async t => {
  const {camera,states,requests,tracks}=fixture(t)
  await camera.start()
  for (const [x,y] of [[-1,0],[0,1.1],[NaN,0],[0,Infinity],['1',0]]) assert.equal(await camera.focus(x,y),false)
  assert.equal(await camera.exposure(NaN),false)
  assert.equal(await camera.torch(1),false)
  assert.equal(requests.length,0)
  assert.equal(await camera.torch(true),true)
  assert.equal(await camera.flip(),true)
  assert.equal(tracks[0].readyState,'ended')
  assert.equal(tracks[0].settings.torch,false)
  assert.deepEqual(requests.at(-1),{torch:false})
  assert.equal(states.at(-1).canFocus,undefined)
  assert.equal(states.at(-1).torch,undefined)
  assert.equal(states.at(-1).exposure,undefined)
  assert.equal(await camera.focus(0,0),false)
  assert.equal(await camera.exposure(0),false)
  assert.equal(await camera.torch(true),false)
  assert.equal(requests.length,2)
  assert.equal(await camera.zoom(1.5),true)
  assert.deepEqual(requests.at(-1),{zoom:1.5})
})

test('ignored or rejected hardware requests never return false success or raw driver details', async t => {
  const {camera,states,errors,tracks}=fixture(t)
  await camera.start()
  tracks[0].applyConstraints=async()=>{}
  assert.equal(await camera.focus(0.5,0.5),false)
  assert.equal(await camera.exposure(1.5),false)
  assert.equal(await camera.torch(true),false)
  assert.equal(states.at(-1).torch,false)
  assert.equal(states.at(-1).exposure,0)
  tracks[0].applyConstraints=async()=>{throw Error('private serial')}
  assert.equal(await camera.focus(0.5,0.5),false)
  assert.equal(errors.length,4)
  assert.doesNotMatch(errors.join(' '),/private serial/)
  assert.equal(tracks[0].readyState,'live')
})

test('if the lamp remains on after switching it off, release the camera immediately', async t => {
  const {camera,tracks,ended,video}=fixture(t)
  await camera.start()
  await camera.torch(true)
  tracks[0].applyConstraints=async()=>{}
  assert.equal(await camera.torch(false),false)
  assert.equal(tracks[0].readyState,'ended')
  assert.equal(video.srcObject,null)
  assert.equal(ended.mock.callCount(),1)
})

test('close interrupts an in-flight adjustment, disarms the light and blocks late state changes', async t => {
  const {camera,tracks,states,requests,errors}=fixture(t)
  await camera.start()
  const pending=Promise.withResolvers()
  const apply=tracks[0].applyConstraints
  tracks[0].applyConstraints=async options=>options.advanced[0].torch ? pending.promise : apply(options)
  const change=camera.torch(true)
  assert.equal(await camera.exposure(0.5),false)
  camera.close()
  assert.equal(await change,false)
  assert.equal(tracks[0].readyState,'ended')
  assert.deepEqual(requests,[{torch:false}])
  pending.resolve()
  await Promise.resolve()
  assert.equal(states.length,1)
  assert.deepEqual(errors,[])
})

test('a stalled driver cannot leave a live camera and a permanent busy state', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {camera,tracks,ended}=fixture(t)
  await camera.start()
  tracks[0].applyConstraints=()=>new Promise(()=>{})
  const change=camera.focus(0,1)
  t.mock.timers.tick(4500)
  assert.equal(await change,false)
  assert.equal(ended.mock.callCount(),1)
  assert.equal(tracks[0].readyState,'ended')
})

test('no hidden page can activate the light', async t => {
  const {camera,tracks,requests,ended}=fixture(t)
  await camera.start()
  document.hidden=true
  assert.equal(await camera.torch(true),false)
  assert.deepEqual(requests,[])
  assert.equal(tracks[0].readyState,'ended')
  assert.equal(ended.mock.callCount(),1)
})
