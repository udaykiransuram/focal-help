import {test} from 'node:test'
import assert from 'node:assert/strict'
import {connectionReader,watchConnection} from '../src/remote/quality.ts'
import {replacePreview} from '../src/remote/preview.ts'

function report() {
  return new Map([
    ['t',{type:'transport',id:'t',selectedCandidatePairId:'chosen'}],
    ['unused',{type:'candidate-pair',nominated:true,state:'succeeded',localCandidateId:'backup'}],
    ['chosen',{type:'candidate-pair',state:'succeeded',localCandidateId:'a',remoteCandidateId:'b',currentRoundTripTime:.042}],
    ['backup',{type:'local-candidate',candidateType:'relay'}],
    ['a',{type:'local-candidate',candidateType:'host',address:'private'}],
    ['b',{type:'remote-candidate',candidateType:'srflx',port:1234}],
    ['v',{type:'inbound-rtp',kind:'video',transportId:'t',ssrc:5,packetsLost:12,packetsReceived:100}],
  ])
}

test('only a selected successful pair establishes the path, with either endpoint able to use a relay',()=>{
  const read=connectionReader()
  const stats=report()
  assert.deepEqual(read(stats),{route:'Direct',quality:'Good',latencyMs:42,lossPercent:undefined})
  stats.get('b').candidateType='relay'
  assert.equal(read(stats).route,'Relay')
  stats.delete('b')
  assert.equal(read(stats).route,'Unknown')
  stats.get('a').candidateType='relay'
  assert.equal(read(stats).route,'Relay')
  stats.get('chosen').state='failed'
  assert.equal(read(stats).route,'Unknown')
  stats.delete('t')
  stats.get('chosen').state='succeeded'
  assert.equal(read(stats).route,'Unknown')
  stats.get('chosen').selected=true
  stats.get('chosen').transportId='t'
  assert.equal(read(stats).route,'Relay')
})

test('select the video transport, excluding unrelated paths and hidden measurements',()=>{
  const stats=report()
  stats.set('data',{type:'transport',id:'data',selectedCandidatePairId:'unused'})
  stats.get('chosen').currentRoundTripTime=NaN
  assert.deepEqual(connectionReader()(stats),{route:'Direct',quality:'Unavailable',latencyMs:undefined,lossPercent:undefined})
  stats.delete('v')
  assert.equal(connectionReader()(stats).route,'Unknown')
  stats.delete('t')
  stats.set('v',{type:'inbound-rtp',kind:'video',transportId:'not-data'})
  stats.get('unused').remoteCandidateId='b'
  assert.equal(connectionReader()(stats).route,'Unknown')
})

test('recent loss, stalls and recovery use video counter deltas and reset after a stream switch',()=>{
  const stats=report()
  const read=connectionReader()
  function next(packetsReceived,packetsLost,ssrc=5) {
    Object.assign(stats.get('v'),{packetsReceived,packetsLost,ssrc})
    return read(stats)
  }
  assert.equal(read(stats).lossPercent,undefined)
  assert.deepEqual(next(194,18),{route:'Direct',quality:'Poor',latencyMs:42,lossPercent:6})
  assert.equal(next(292,20).quality,'Fair')
  assert.equal(next(392,20).quality,'Good')
  next(392,20)
  assert.equal(next(392,20).quality,'Poor')
  assert.equal(next(400,20).quality,'Good')
  assert.equal(next(410,60,6).lossPercent,undefined)
  assert.equal(next(20,1,6).lossPercent,undefined)
})

test('camera uses receiver feedback and the current round trip, never audio or stale streams',()=>{
  const stats=report()
  stats.set('v',{type:'outbound-rtp',kind:'video',ssrc:6,packetsSent:990})
  stats.set('old',{type:'remote-inbound-rtp',kind:'video',ssrc:5,fractionLost:1})
  stats.set('a1',{type:'remote-inbound-rtp',kind:'audio',ssrc:6,fractionLost:1})
  stats.set('feedback',{type:'remote-inbound-rtp',kind:'video',ssrc:6,fractionLost:.125,roundTripTime:.22})
  const sample=()=>connectionReader()(stats)
  assert.deepEqual(sample(),{route:'Direct',quality:'Poor',latencyMs:42,lossPercent:12.5})
  stats.get('feedback').fractionLost=0
  stats.get('chosen').currentRoundTripTime=.4
  assert.equal(sample().quality,'Poor')
  delete stats.get('chosen').currentRoundTripTime
  assert.equal(sample().quality,'Fair')
})

test('sampling survives missing stats, clears stale estimates and ignores results after teardown',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  const abort=new AbortController()
  const updates=[]
  const pending=Promise.withResolvers()
  const pc={getStats:t.mock.fn(async()=>{throw Error('unsupported')})}
  watchConnection(pc,abort.signal,c=>updates.push(c),()=>assert.fail())
  await Promise.resolve()
  assert.deepEqual(updates.pop(),{quality:'Unavailable',route:'Unknown'})
  pc.iceConnectionState='disconnected'
  t.mock.timers.tick(3000)
  assert.deepEqual(updates.pop(),{quality:'Interrupted',route:'Unknown'})
  pc.iceConnectionState='connected'
  pc.getStats=t.mock.fn(()=>pending.promise)
  t.mock.timers.tick(6000)
  assert.equal(pc.getStats.mock.callCount(),1)
  assert.equal(updates.pop().quality,'Unavailable')
  abort.abort()
  pending.resolve(report())
  await Promise.resolve()
  t.mock.timers.tick(6000)
  assert.equal(pc.getStats.mock.callCount(),1)
  assert.equal(updates.length,0)
})

test('preview applies sender-only limits before the first frame and restores limits after lens switches',async()=>{
  const signal=new AbortController().signal
  let encodings=[{active:true}]
  const track=Object.freeze({kind:'video'})
  const expected=[{active:true,maxBitrate:1_200_000,maxFramerate:24}]
  const sender={
    getParameters:()=>({encodings:structuredClone(encodings)}),
    setParameters:async params=>{encodings=params.encodings},
    replaceTrack:async next=>{
      if (!next) return
      assert.equal(next,track)
      assert.deepEqual(encodings,expected)
      encodings=[{active:true}]
    },
  }
  await replacePreview(sender,track,signal)
  assert.deepEqual(encodings,expected)
  await replacePreview(sender,null,signal)
  await replacePreview(sender,track,signal)
  assert.deepEqual(encodings,expected)
})

test('reporting high traffic warns and ends a relayed call only, without affecting direct calls',async t=>{
  t.mock.timers.enable({apis:['setInterval']})
  const abort=new AbortController()
  const stats=report()
  const updates=[]
  stats.get('t').bytesReceived=401_000_000
  watchConnection({getStats:async()=>stats},abort.signal,c=>updates.push(c),()=>abort.abort())
  await Promise.resolve()
  assert.equal(updates.pop().route,'Direct')
  stats.get('a').candidateType='relay'
  stats.get('t').bytesReceived=350_000_000
  t.mock.timers.tick(3000)
  await Promise.resolve()
  assert.equal(updates.pop().usageWarning,true)
  assert.equal(abort.signal.aborted,false)
  stats.get('t').bytesSent=50_000_000
  t.mock.timers.tick(3000)
  await Promise.resolve()
  assert.equal(abort.signal.aborted,true)
})

test('encoding limits preserve stricter settings and fall back to bitrate only or native behavior',async()=>{
  const signal=new AbortController().signal
  let encodings=[{maxBitrate:400_000,maxFramerate:15},{}]
  const sender={
    getParameters:()=>({encodings:structuredClone(encodings)}),
    setParameters:async params=>{
      if (params.encodings[1].maxFramerate) throw Error('unsupported')
      encodings=params.encodings
    },
    replaceTrack:async()=>{},
  }
  await replacePreview(sender,{},signal)
  assert.deepEqual(encodings,[{maxBitrate:400_000,maxFramerate:15},{maxBitrate:600_000}])
  let attached=false
  await replacePreview({replaceTrack:async()=>{attached=true}}, {},signal)
  assert.equal(attached,true)
  await assert.rejects(replacePreview({replaceTrack:async()=>{throw Error('no camera')}}, {},signal),/no camera/)
})

test('ending during sender setup prevents the track from being attached',async()=>{
  const abort=new AbortController()
  const sender={
    getParameters:()=>({encodings:[{}]}),
    setParameters:async()=>abort.abort(),
    replaceTrack:async()=>assert.fail('session closed'),
  }
  await replacePreview(sender,{},abort.signal)
})
