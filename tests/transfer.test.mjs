import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {setImmediate as nextTurn} from 'node:timers/promises'
import {PhotoTransfer} from '../src/remote/transfer.ts'

const jpeg=readFileSync(new URL('../public/focal.jpg',import.meta.url))
const original=(data=jpeg,type='image/jpeg')=>{
  const blob=new Blob([data],{type})
  return {blob,size:blob.size,url:'blob:host-only',name:'ignore-this-name.html',type:'photo'}
}

// Reliable and ordered. Draining is explicit to exercise the browser buffer limit,
// simultaneous offers, queued packets from cancelled transfers and late callbacks.
function endpoint(t,host,options={}) {
  const states=[], shots=[], queue=[]
  const channel={
    label:'focal-original-v1',ordered:true,bufferedAmount:0,readyState:'open',
    send(data) {
      assert.equal(this.readyState,'open')
      this.bufferedAmount+=typeof data==='string'?data.length:data.byteLength
      queue.push(data)
    },
    close(){ this.readyState='closed' },
    ...options,
  }
  const events={update:s=>states.push(s),received:s=>shots.push(s),canReceive:()=>true}
  const engine=new PhotoTransfer(channel,host,events)
  t.after(()=>{
    engine.close()
    for(const shot of shots) URL.revokeObjectURL(shot.url)
  })
  return {
    engine,channel,states,events,shots,queue,
    get state(){return states.at(-1)},
    get phase(){return states.at(-1).phase},
    inject(data){channel.onmessage?.({data:data instanceof ArrayBuffer?data:JSON.stringify(data)})},
    flush(to) {
      const previous=channel.bufferedAmount
      channel.bufferedAmount=0
      for(const data of queue.splice(0)) to.channel.onmessage?.({data})
      if(previous>channel.bufferedAmountLowThreshold) channel.onbufferedamountlow?.()
    },
  }
}

function pair(t) {
  const h=endpoint(t,true), c=endpoint(t,false)
  async function until(condition) {
    const deadline=performance.now()+3000
    while(!condition()) {
      if(performance.now()>deadline) assert.fail('Stalled at '+h.phase+' / '+c.phase)
      await nextTurn()
      h.flush(c)
      c.flush(h)
    }
  }
  return {h,c,until}
}

test('already-open and connecting channels initialize once and close independently',t=>{
  const {h,c}=pair(t)
  assert.equal(h.phase,'idle')
  assert.equal(c.channel.binaryType,'arraybuffer')
  const pending=endpoint(t,false,{readyState:'connecting'})
  pending.engine.request()
  assert.equal(pending.phase,'connecting')
  pending.channel.readyState='open'
  pending.channel.onopen()
  assert.equal(pending.phase,'idle')
  pending.engine.request()
  pending.channel.onopen()
  assert.equal(pending.phase,'requesting')
  pending.channel.onerror()
  pending.engine.close()
  assert.equal(pending.phase,'closed')
  assert.equal(pending.channel.onmessage,null)
  assert.equal(pending.channel.onbufferedamountlow,null)
  assert.equal(h.phase,'idle')
  for(const opts of [{ordered:false},{label:'other'},{maxRetransmits:1},{maxPacketLifeTime:100}]) {
    assert.equal(endpoint(t,true,opts).phase,'closed')
  }
})

test('direct offer awaits explicit acceptance and delivers a byte-for-byte original with bounded buffering',async t=>{
  const {h,c,until}=pair(t)
  const shot=original()
  h.engine.offer(shot)
  await until(()=>c.phase==='offered')
  assert.equal(h.phase,'offering')
  assert.equal(c.state.size,jpeg.length)
  assert.equal(h.state.bytes,0)
  assert.equal(c.shots.length,0)
  c.engine.request()
  c.engine.offer(shot)
  assert.equal(c.queue.length,0)
  c.engine.accept()
  c.flush(h)
  assert.equal(h.phase,'sending')
  assert.ok(h.channel.bufferedAmount<=128*1024)
  assert.ok(h.state.bytes<jpeg.length)
  assert.ok(h.queue.length>1 && h.queue.every(frame=>frame instanceof ArrayBuffer && frame.byteLength<=16*1024))
  await until(()=>h.phase==='sent')
  assert.equal(c.phase,'received')
  assert.equal(c.state.bytes,jpeg.length)
  assert.equal(h.state.bytes,jpeg.length)
  assert.equal(c.shots.length,1)
  const [received]=c.shots
  assert.match(received.name,/^Focal-original-[\dTZ-]+\.jpg$/)
  assert.equal(received.type,'photo')
  assert.equal(received.size,jpeg.length)
  assert.equal(received.blob.type,'image/jpeg')
  assert.notEqual(received.url,shot.url)
  assert.deepEqual(Buffer.from(await received.blob.arrayBuffer()),jpeg)
  assert.deepEqual(Buffer.from(await (await fetch(received.url)).arrayBuffer()),jpeg)
})

test('controller request sends nothing without explicit host consent and uses the exact chosen photo',async t=>{
  const {h,c,until}=pair(t)
  c.engine.request()
  c.flush(h)
  assert.equal(h.phase,'requested')
  h.engine.accept()
  h.engine.request()
  assert.equal(h.queue.length,0)
  h.engine.decline()
  h.flush(c)
  assert.equal(c.phase,'declined')
  c.engine.request()
  c.flush(h)
  const chosen=Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,254,0,4,27,28]),jpeg.subarray(2)])
  h.engine.offer(original(chosen))
  h.engine.offer(original())
  await until(()=>h.phase==='sent')
  assert.equal(c.shots.length,1)
  assert.deepEqual(Buffer.from(await c.shots[0].blob.arrayBuffer()),chosen)
})

test('a JPEG exactly at the 12 MiB limit fits and recovers from a missed low-buffer event',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {h,c,until}=pair(t)
  // Insert well-formed JPEG comment segments without changing the image.
  const segments=[jpeg.subarray(0,2)]
  let remaining=12*1024*1024-jpeg.length
  while(remaining) {
    const length=Math.min(remaining,65535)
    const segment=Buffer.alloc(length)
    segment.writeUInt16BE(0xfffe)
    segment.writeUInt16BE(length-2,2)
    segments.push(segment)
    remaining-=length
  }
  const data=Buffer.concat([...segments,jpeg.subarray(2)])
  h.engine.offer(original(data))
  await until(()=>c.phase==='offered')
  c.engine.accept()
  c.flush(h)
  const handler=h.channel.onbufferedamountlow
  h.channel.onbufferedamountlow=null
  h.flush(c)
  assert.equal(h.queue.length,0)
  t.mock.timers.tick(250)
  assert.ok(h.queue.length>0)
  h.channel.onbufferedamountlow=handler
  await until(()=>h.phase==='sent')
  assert.deepEqual(Buffer.from(await c.shots[0].blob.arrayBuffer()),data)
})

test('decline and delayed consent cannot authorize another photo',async t=>{
  const {h,c,until}=pair(t)
  h.engine.offer(original())
  await until(()=>c.phase==='offered')
  c.engine.decline()
  c.flush(h)
  assert.equal(h.phase,'declined')
  h.engine.offer(original())
  await until(()=>c.phase==='offered')
  h.inject({kind:'accept',id:2})
  c.inject({kind:'cancel',id:2})
  assert.equal(h.phase,'offering')
  assert.equal(c.phase,'offered')
  assert.equal(h.queue.length,0)
  c.engine.accept()
  await until(()=>h.phase==='sent')
  assert.equal(c.shots.length,1)
})

test('crossed requests and direct offers never bypass explicit consent',async t=>{
  const {h,c,until}=pair(t)
  h.engine.offer(original())
  c.engine.request()
  c.flush(h)
  await until(()=>c.phase==='offered')
  assert.equal(h.phase,'offering')
  assert.equal(h.state.bytes,0)
  assert.equal(c.shots.length,0)
  c.engine.decline()
  c.flush(h)
  c.engine.request()
  c.inject({kind:'offer',id:4,size:1200,digest:'0'.repeat(64)})
  assert.equal(c.phase,'requesting')
  assert.equal(JSON.parse(c.queue.at(-1)).kind,'busy')
  c.flush(h)
  h.engine.offer(original())
  await until(()=>h.phase==='sent')
  assert.equal(c.shots.length,1)
})

test('cancelling during preparation or buffered sending releases the job and permits retry',async t=>{
  const {h,c,until}=pair(t)
  h.engine.offer(original())
  h.engine.cancel()
  assert.equal(h.phase,'cancelled')
  h.engine.offer(original())
  await until(()=>c.phase==='offered')
  c.engine.accept()
  c.flush(h)
  assert.equal(h.phase,'sending')
  c.engine.cancel()
  c.flush(h)
  assert.equal(h.phase,'cancelled')
  h.flush(c)
  assert.equal(c.shots.length,0)
  c.engine.request()
  c.flush(h)
  h.engine.offer(original())
  await until(()=>h.phase==='sent')
  assert.equal(c.shots.length,1)
})

test('invalid type, missing blob, mismatched size, oversized or disguised content cannot be sent',async t=>{
  const {h,c,until}=pair(t)
  for(const shot of [
    {...original(),type:'video'}, {...original(),blob:undefined}, {...original(),size:4},
    original(jpeg,'image/png'),original(new Uint8Array(12*1024*1024+1)),
    original('<html>'),original(Buffer.concat([jpeg,Buffer.from('trailing bytes')])),
  ]) {
    c.engine.request()
    c.flush(h)
    h.engine.offer(shot)
    await until(()=>c.phase==='error')
    assert.equal(h.phase,'error')
    assert.equal(c.shots.length,0)
  }
})

test('bad metadata and unsolicited bytes cannot start a transfer',t=>{
  const c=endpoint(t,false)
  const offer={kind:'offer',id:2,size:jpeg.length,digest:'a'.repeat(64)}
  for(const p of [
    {size:0},{size:12*1024*1024+1},{size:1.5},{name:'fake.html'},{digest:'wrong'},
    {id:3},{id:'2'},{id:0},{id:2**32},{id:-1},{id:NaN},{kind:'request'},
  ]) c.inject({...offer,...p})
  c.inject(new ArrayBuffer(256))
  assert.equal(c.phase,'idle')
  c.inject(offer)
  assert.equal(c.phase,'offered')
  const frame=new ArrayBuffer(16384)
  new DataView(frame).setUint32(0,2)
  c.inject(frame)
  assert.equal(c.phase,'error')
  assert.equal(c.shots.length,0)
})

for(const damage of ['offset','length','digest','duplicate']) {
  test('rejects '+damage+' errors even on a consented transfer',async t=>{
    const {h,c,until}=pair(t)
    h.engine.offer(original())
    await until(()=>c.phase==='offered')
    c.engine.accept()
    c.flush(h)
    if(damage==='offset') new DataView(h.queue[0]).setUint32(4,1)
    if(damage==='length') h.queue[0]=h.queue[0].slice(0,100)
    if(damage==='digest') new Uint8Array(h.queue[0])[12000]^=1
    if(damage==='duplicate') h.queue[1]=h.queue[0]
    await until(()=>c.phase==='error')
    assert.equal(h.phase,'error')
    assert.equal(c.shots.length,0)
  })
}

test('receiver capacity is checked before requesting, accepting, and committing the photo',async t=>{
  const {h,c,until}=pair(t)
  let room=false
  c.events.canReceive=()=>room
  c.engine.request()
  assert.equal(c.phase,'error')
  assert.equal(c.queue.length,0)
  room=true
  h.engine.offer(original())
  await until(()=>c.phase==='offered')
  room=false
  c.engine.accept()
  c.flush(h)
  assert.equal(h.phase,'error')
  room=true
  h.engine.offer(original())
  await until(()=>c.phase==='offered')
  c.engine.accept()
  room=false
  await until(()=>h.phase==='error')
  assert.equal(c.shots.length,0)
})

test('timeout clears consent and queued work so a fresh request can start',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {h,c}=pair(t)
  c.engine.request()
  c.flush(h)
  t.mock.timers.tick(90_000)
  assert.equal(c.phase,'error')
  assert.equal(h.phase,'error')
  c.engine.request()
  h.flush(c)
  c.flush(h)
  assert.equal(h.phase,'requested')
  h.engine.decline()
  h.flush(c)
  assert.equal(c.phase,'declined')
})

test('closing while the final image is decoding cannot publish a stale photo',async t=>{
  const {h,c,until}=pair(t)
  const gate=Promise.withResolvers()
  let decoding=false, closed=false
  const originalDescriptor=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap')
  Object.defineProperty(globalThis,'createImageBitmap',{configurable:true,value:()=>{
    decoding=true
    return gate.promise
  }})
  t.after(()=>originalDescriptor?Object.defineProperty(globalThis,'createImageBitmap',originalDescriptor):delete globalThis.createImageBitmap)
  c.engine.request()
  c.flush(h)
  h.engine.offer(original())
  await until(()=>decoding)
  assert.equal(h.phase,'sending')
  c.engine.close()
  gate.resolve({close(){closed=true}})
  await nextTurn()
  assert.ok(closed)
  assert.equal(c.phase,'closed')
  assert.equal(c.shots.length,0)
})
