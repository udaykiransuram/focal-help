import {test} from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate} from 'node:timers/promises'
import {sequence, supported, validPlan, validProgress} from '../src/remote/sequence.ts'
import {allowedPacket, readPacket} from '../src/remote/protocol.ts'

const camera = {
  lens:'environment', canFlip:true, canRecord:true, recording:false,
  zoom:1, minZoom:1, maxZoom:4, zoomStep:0.25,
}
const single = {count:1, delay:0}
const encode = packet => readPacket(JSON.stringify(packet))

function setup(t) {
  t.mock.timers.enable({apis:['setTimeout','Date']})
  const controller = new AbortController()
  const events = []
  const actions = {
    now:() => Date.now(),
    progress: p => { events.push([Date.now(), 'tick', p.seconds, p.index, p.total]); return true },
    zoom: async n => { events.push([Date.now(), 'zoom', n]); return true },
    flip: async () => { events.push([Date.now(), 'flip']); return true },
    capture: async () => { events.push([Date.now(), 'photo']); return true },
  }
  return {
    events, actions,
    run: plan => sequence(plan, controller.signal, actions),
    cancel: () => controller.abort(),
    // Flush continuations after the mocked timeout, including async capture.
    async advance(ms) { t.mock.timers.tick(ms); await setImmediate() },
  }
}

test('one camera countdown precedes a spaced burst and late ticks do not accumulate drift', async t => {
  const {events, run, advance} = setup(t)
  const done = run({count:3, delay:2, zoom:1.5})
  await advance(0)
  await advance(1100)
  await advance(899)
  assert.deepEqual(events, [[0,'zoom',1.5], [0,'tick',2,1,3], [1100,'tick',1,1,3]])
  await advance(1)
  await advance(549)
  assert.deepEqual(events.at(-1), [2000,'photo'])
  await advance(1)
  await advance(550)
  assert.equal(await done, true)
  assert.deepEqual(events.slice(3), [
    [2000,'tick',0,1,3], [2000,'photo'],
    [2550,'tick',0,2,3], [2550,'photo'],
    [3100,'tick',0,3,3], [3100,'photo'],
  ])
})

test('cancelling just before the shutter prevents all captures and future ticks', async t => {
  const {events, run, advance, cancel} = setup(t)
  const done = run({count:5, delay:1})
  await advance(999)
  cancel()
  assert.equal(await done, false)
  await advance(10_000)
  assert.deepEqual(events, [[0,'tick',1,1,5]])
  assert.equal(await run({...single, flip:true}), false)
  assert.equal(events.length, 1)
})

test('cancelling a running burst keeps only the already completed exposure', async t => {
  const {events, run, advance, cancel} = setup(t)
  const done = run({count:5, delay:0})
  await advance(0)
  await advance(500)
  cancel()
  assert.equal(await done, false)
  await advance(5000)
  assert.deepEqual(events, [[0,'tick',0,1,5], [0,'photo']])
})

test('a late lens switch cannot trigger a shutter after the session is cancelled', async t => {
  const {events, run, cancel, actions} = setup(t)
  const {promise, resolve} = Promise.withResolvers()
  actions.flip = () => promise
  const done = run({...single, flip:true})
  cancel()
  resolve(true)
  assert.equal(await done, false)
  assert.deepEqual(events, [])
})

test('a hidden camera page blocks both an active countdown and new adjustments', async t => {
  const {events, run, advance} = setup(t)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const page = {hidden:false}
  Object.defineProperty(globalThis, 'document', {value:page, configurable:true})
  t.after(() => previous ? Object.defineProperty(globalThis, 'document', previous) : delete globalThis.document)
  const done = run({count:1, delay:1})
  page.hidden = true
  await advance(1000)
  assert.equal(await done, false)
  assert.equal(await run({...single, zoom:2}), false)
  assert.deepEqual(events, [[0,'tick',1,1,1]])
})

test('a suspended countdown never fires a stale shutter on resume', async t => {
  const {events, run, advance} = setup(t)
  const done = run({count:1, delay:1})
  await advance(2001)
  assert.equal(await done, false)
  assert.deepEqual(events, [[0,'tick',1,1,1]])
})

test('a suspended burst never fires another shutter more than a second late', async t => {
  const {events, run, advance} = setup(t)
  const done = run({count:2, delay:0})
  await advance(0)
  await advance(1551)
  assert.equal(await done, false)
  assert.deepEqual(events, [[0,'tick',0,1,2], [0,'photo']])
})

test('adjustment-only plans never expose a frame and a failed adjustment blocks the shot', async t => {
  const {events, run, actions} = setup(t)
  assert.equal(await run({count:0, delay:0, flip:true}), true)
  assert.equal(await run({count:0, delay:0, zoom:2.25}), true)
  actions.zoom = actions.flip = async () => false
  assert.equal(await run({...single, zoom:2}), false)
  assert.equal(await run({...single, flip:true}), false)
  assert.deepEqual(events, [[0,'flip'], [0,'zoom',2.25]])
})

test('a disconnected control channel or failed capture stops the remaining burst', async t => {
  const {events, run, actions} = setup(t)
  actions.capture = async () => false
  assert.equal(await run({count:5, delay:0}), false)
  actions.progress = () => false
  actions.capture = async () => assert.fail('shutter without a working control channel')
  assert.equal(await run(single), false)
  assert.deepEqual(events, [[0,'tick',0,1,5]])
})

test('camera readiness requires an idle camera, available lens and a reachable zoom step', () => {
  assert.equal(supported(single, camera), true)
  assert.equal(supported(single, {...camera, recording:true}), false)
  assert.equal(supported({...single, flip:true}, {...camera, canFlip:false}), false)
  assert.equal(supported({...single, zoom:1}, {...camera, maxZoom:1}), false)
  for (const zoom of [1,1.25,3.75,4]) assert.equal(supported({...single, zoom}, camera), true)
  for (const zoom of [0.5,1.2,2.125,4.25]) assert.equal(supported({...single, zoom}, camera), false)
  assert.equal(supported({...single, zoom:1.3}, {...camera, zoomStep:0.1}), true)
})

test('invalid capture plans cannot become peer requests or run any camera action', async t => {
  const {events, run} = setup(t)
  assert.equal(validPlan({count:5, delay:10, zoom:1000}), true)
  for (const plan of [
    null, [], 'photo', {}, {count:1}, {delay:0}, {count:0, delay:0},
    {count:0, delay:1, flip:true}, {...single, flip:false}, {...single, zoom:2, flip:true},
    {...single, record:true}, {...single, zoom:'2'}, {...single, flip:1},
    ...[-1,0.5,6,'3',false].map(count => ({...single, count})),
    ...[-1,1.5,11,'1',null].map(delay => ({...single, delay})),
    ...[-1,0,1001,NaN,Infinity,null].map(zoom => ({...single, zoom})),
  ]) {
    assert.equal(validPlan(plan), false)
    assert.equal(supported(plan, camera), false)
    assert.equal(encode({kind:'plan',plan}), null)
    assert.equal(await run(plan), false)
  }
  assert.deepEqual(events, [])
})

test('only bounded countdown and availability messages reach the controller', () => {
  const tick = {seconds:10, index:1, total:5}
  assert.equal(validProgress(tick), true)
  assert.equal(validProgress({seconds:0, index:5, total:5}), true)
  for (const progress of [
    null, {}, [], {...tick, seconds:11}, {...tick, seconds:-1}, {...tick, seconds:0.5},
    {...tick, total:0}, {...tick, total:6}, {...tick, index:0}, {...tick, index:6},
    {...tick, index:1.2}, {...tick, total:'5'},
  ]) {
    assert.equal(validProgress(progress), false)
    assert.equal(encode({kind:'tick',progress}), null)
  }
  for (const photo of [null, 1, 'yes', {}]) assert.equal(encode({kind:'available', photo}), null)
  for (const [packet, limit] of [
    [{kind:'plan', plan:single}, 512],
    [{kind:'tick', progress:tick}, 512],
    [{kind:'ink', mark:{action:'clear'}}, 4096],
  ]) {
    const wire = JSON.stringify(packet).padEnd(limit)
    assert.deepEqual(readPacket(wire), packet)
    assert.equal(readPacket(wire + ' '), null)
  }
  assert.equal(encode({kind:'ink', mark:{action:'photo'}}), null)
})

test('shutter checks carry only a positive integer and never reach the camera command handler', () => {
  for (const kind of ['check-shot','shot-ready']) {
    for (const id of [0,-1,null,'1',1.5,Number.MAX_SAFE_INTEGER+1]) {
      assert.equal(encode({kind,id}),null)
    }
    const packet=encode({kind,id:1,action:'photo'})
    assert.deepEqual(packet,{kind,id:1})
    for (const host of [true,false]) assert.equal(allowedPacket(packet,host),false)
  }
  assert.deepEqual(encode({kind:'studio',shotCheck:'yes'}),{kind:'studio'})
  assert.deepEqual(encode({kind:'studio',shotCheck:true}),{kind:'studio',shotCheck:true})
})

test('the camera accepts commands, the controller accepts outcomes, and both accept drawing', () => {
  const kinds = (...names) => names.map(kind => ({kind}))
  const groups = [
    [true, false, [{kind:'command', action:'photo'}, {kind:'plan', plan:single}, {kind:'cancel'}]],
    [false, true, [
      {kind:'tick', progress:{seconds:0, index:1, total:3}}, {kind:'available', photo:false},
      {kind:'state', info:camera}, {kind:'saved', media:'photo'},
      ...kinds('cancelled','complete','busy','failed','full','space'),
    ]],
    [true, true, [{kind:'ink', mark:{action:'clear'}}, {kind:'studio'}]],
    // Session lifecycle messages are handled separately by the peer.
    [false, false, [{kind:'verify', code:'123456'}, ...kinds('live','heartbeat','end')]],
  ]
  for (const [host, controller, packets] of groups) for (const packet of packets) {
    const parsed = encode(packet)
    assert.deepEqual(parsed, packet)
    assert.equal(allowedPacket(parsed, true), host, packet.kind)
    assert.equal(allowedPacket(parsed, false), controller, packet.kind)
  }
})
