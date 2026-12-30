import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Camera} from '../src/remote/media.ts'

function fixture(t, ImageCapture) {
  const calls = [], tracks = [], sent = [], errors = [], states = [], shots = [], recordings = []
  const video = {play: async () => {}, srcObject: null, readyState: 4, videoWidth: 640, videoHeight: 360}
  const canvas = {
    getContext: () => ({drawImage: source => assert.equal(source, video)}),
    toBlob: (done, type) => done(new Blob(['image'], {type})),
  }
  function getStream(mode = 'environment') {
    const track = new EventTarget()
    let zoom = 1
    Object.assign(track, {
      readyState: 'live',
      stop() { this.readyState = 'ended' },
      getSettings: () => ({facingMode: mode, deviceId: mode + '-id', zoom}),
      getCapabilities: () => ({zoom: {min: 1, max: 4, step: 0.25}}),
      applyConstraints: async ({advanced}) => { zoom = advanced[0].zoom },
    })
    tracks.push(track)
    return {getTracks: () => [track], getVideoTracks: () => [track]}
  }
  const devices = {
    enumerateDevices: async () => [{kind: 'videoinput'}, {kind: 'videoinput'}],
    getUserMedia: async options => {
      calls.push(options)
      return getStream(options.video.facingMode?.exact)
    },
  }
  class Recorder {
    static isTypeSupported = type => type === 'video/webm'
    constructor(stream, {mimeType}) {
      this.stream = stream
      this.mimeType = mimeType
      this.state = 'inactive'
      recordings.push(this)
    }
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive' }
    finish() {
      this.ondataavailable?.({data: new Blob(['clip'], {type: this.mimeType})})
      this.onstop?.()
    }
  }
  const globals = {
    ImageCapture,
    navigator: {mediaDevices: devices},
    document: {createElement: name => { assert.equal(name, 'canvas'); return canvas }},
    MediaRecorder: Recorder,
  }
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {value, configurable: true})
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name])
  }
  const ended = t.mock.fn()
  const callbacks = {
    ended,
    error: error => errors.push(error),
    state: info => states.push(info),
    track: async track => sent.push(track),
    shot: shot => shots.push(shot),
  }
  const camera = new Camera(video, callbacks)
  t.after(() => {
    camera.close()
    for (const shot of shots) URL.revokeObjectURL(shot.url)
  })
  return {camera, devices, getStream, calls, tracks, sent, states, errors, shots, recordings, video, canvas, ended, callbacks}
}

test('camera starts only on request and releases video on hardware loss', async t => {
  const {camera, calls, tracks, sent, video, ended} = fixture(t)
  assert.equal(calls.length, 0)
  assert.equal(await camera.capture(), false)
  const starting = camera.start()
  assert.equal(await camera.start(), false)
  assert.equal(await starting, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].audio, false)
  assert.equal(calls[0].video.facingMode.ideal, 'environment')
  assert.equal(video.muted && video.playsInline, true)
  tracks[0].dispatchEvent(new Event('ended'))
  camera.close()
  assert.deepEqual(sent, [tracks[0], null])
  assert.equal(video.srcObject, null)
  assert.equal(ended.mock.callCount(), 1)
  assert.equal(await camera.start(), false)
})

test('camera denial is recoverable and does not expose a raw device error', async t => {
  const {camera, devices, errors} = fixture(t)
  const get = devices.getUserMedia
  devices.getUserMedia = async () => { throw new DOMException('private details', 'NotAllowedError') }
  assert.equal(await camera.start(), false)
  assert.match(errors[0], /Allow camera access/)
  assert.doesNotMatch(errors[0], /private/)
  devices.getUserMedia = get
  assert.equal(await camera.start(), true)
})

test('a late camera permission grant cannot restart a closed session', async t => {
  const {camera, devices, getStream, tracks, sent, states, video} = fixture(t)
  const {promise, resolve} = Promise.withResolvers()
  devices.getUserMedia = () => promise
  const starting = camera.start()
  camera.close()
  resolve(getStream())
  assert.equal(await starting, false)
  assert.equal(tracks[0].readyState, 'ended')
  assert.equal(video.srcObject, null)
  assert.deepEqual(sent, [null])
  assert.equal(states.length, 0)
})

test('a hidden page never prompts for a new camera', async t => {
  const {camera, calls, ended} = fixture(t)
  document.hidden = true
  assert.equal(await camera.start(), false)
  assert.equal(calls.length, 0)
  assert.equal(ended.mock.callCount(), 1)
})

test('permission granted in the background stops the stream before preview or device lookup', async t => {
  const {camera, devices, getStream, tracks, sent, ended, video} = fixture(t)
  const {promise, resolve} = Promise.withResolvers()
  devices.getUserMedia = () => promise
  const play = t.mock.method(video, 'play')
  const enumerate = t.mock.method(devices, 'enumerateDevices')
  const grant = camera.start()
  document.hidden = true
  resolve(getStream())
  assert.equal(await grant, false)
  assert.equal(tracks[0].readyState, 'ended')
  assert.equal(play.mock.callCount(), 0)
  assert.equal(enumerate.mock.callCount(), 0)
  assert.equal(ended.mock.callCount(), 1)
  assert.deepEqual(sent, [null])
})

test('a camera that becomes hidden during preview setup cannot be sent to a peer', async t => {
  const {camera, tracks, video, sent} = fixture(t)
  video.play = async () => { document.hidden = true }
  assert.equal(await camera.start(), false)
  assert.equal(tracks[0].readyState, 'ended')
  assert.equal(video.srcObject, null)
  assert.deepEqual(sent, [null])
})

test('flip releases the previous track, switches lenses and restores after failure', async t => {
  const {camera, devices, tracks, sent, states, calls} = fixture(t)
  await camera.start()
  assert.equal(states.at(-1).canFlip, true)
  assert.equal(await camera.flip(), true)
  assert.equal(tracks[0].readyState, 'ended')
  assert.equal(states.at(-1).lens, 'user')
  assert.deepEqual(sent, [tracks[0], null, tracks[1]])
  const get = devices.getUserMedia
  devices.getUserMedia = options => {
    if (options.video.deviceId) return get(options)
    throw new DOMException('camera busy', 'NotReadableError')
  }
  assert.equal(await camera.flip(), false)
  assert.equal(calls.at(-1).video.deviceId.exact, 'user-id')
  assert.equal(sent.at(-1).readyState, 'live')
})

test('closing during a flip does not retry a different camera or publish a late track', async t => {
  const {camera, devices, getStream, tracks, sent} = fixture(t)
  await camera.start()
  const {promise, resolve} = Promise.withResolvers()
  devices.getUserMedia = () => promise
  const switching = camera.flip()
  await Promise.resolve()
  camera.close()
  resolve(getStream('user'))
  assert.equal(await switching, false)
  assert.ok(tracks.every(track => track.readyState === 'ended'))
  assert.deepEqual(sent.filter(Boolean), [tracks[0]])
})

test('zoom honors native limits and cannot invent unsupported controls', async t => {
  const {camera, states, tracks} = fixture(t)
  await camera.start()
  assert.equal(await camera.zoom(NaN), false)
  assert.equal(await camera.zoom(9), true)
  assert.equal(states.at(-1).zoom, 4)
  assert.equal(await camera.zoom(1.18), true)
  assert.equal(states.at(-1).zoom, 1.25)
  tracks[0].applyConstraints = async () => {}
  assert.equal(await camera.zoom(1.5), false)
  assert.equal(await camera.zoom(3), false)
  assert.equal(states.at(-1).zoom, 1.25)
})

test('an unavailable hardware capability leaves the preview usable', async t => {
  const {camera, states, devices, getStream} = fixture(t)
  devices.enumerateDevices = async () => []
  devices.getUserMedia = async () => {
    const stream = getStream()
    stream.getVideoTracks()[0].getCapabilities = undefined
    return stream
  }
  await camera.start()
  assert.equal(states.at(-1).canFlip, false)
  assert.equal(await camera.flip(), false)
  assert.equal(await camera.zoom(2), false)
  assert.equal(await camera.capture(), true)
})

test('photos require a decoded frame, stay local and ignore encodes that finish after close', async t => {
  const {camera, video, canvas, shots} = fixture(t)
  await camera.start()
  video.readyState = 1
  assert.equal(await camera.capture(), false)
  video.readyState = 4
  assert.equal(await camera.capture(), true)
  assert.match(shots[0].name, /\.jpg$/)
  assert.match(shots[0].url, /^blob:/)
  assert.equal(shots[0].source, 'preview')
  assert.equal(shots[0].blob.type, 'image/jpeg')
  let finish
  canvas.toBlob = done => { finish = done }
  const capture = camera.capture()
  assert.equal(await camera.capture(), false)
  camera.close()
  finish(new Blob(['too late']))
  assert.equal(await capture, false)
  assert.equal(shots.length, 1)
})

function nativeFixture(t, options={}) {
  const jpeg = new Blob([Uint8Array.of(255,216,255,225,0,2,255,217)], {type:'image/jpeg'})
  const caps = {
    fillLightMode:['auto','off','flash'], redEyeReduction:'controllable',
    imageWidth:{max:4032}, imageHeight:{max:3024},
  }
  const takePhoto = t.mock.fn(options.take ?? (async () => jpeg))
  const selected = []
  const setup = fixture(t, class {
    constructor(track) { selected.push(track) }
    async getPhotoCapabilities() { return options.caps ? options.caps() : caps }
    takePhoto = takePhoto
  })
  const encode = t.mock.method(setup.canvas, 'toBlob')
  return {...setup, jpeg, takePhoto, encode, selected}
}

test('native JPEG capture requests maximum dimensions with flash off, preserving the original bytes through lens changes', async t => {
  const {camera, takePhoto, shots, jpeg, tracks, encode, selected} = nativeFixture(t)
  await camera.start()
  assert.equal(await camera.capture(), true)
  assert.equal(await camera.flip(), true)
  assert.equal(await camera.capture(), true)
  assert.deepEqual(selected, tracks)
  assert.equal(takePhoto.mock.callCount(), 2)
  for (const call of takePhoto.mock.calls) {
    assert.deepEqual(call.arguments, [{fillLightMode:'off',redEyeReduction:false,imageWidth:4032,imageHeight:3024}])
  }
  assert.equal(encode.mock.callCount(), 0)
  assert.equal(shots.length, 2)
  for (const shot of shots) {
    assert.equal(shot.source, 'native')
    assert.equal(shot.blob, jpeg)
    assert.equal(shot.size, jpeg.size)
  }
})

test('unknown flash modes and forced preflash use only the existing video frame', async t => {
  let caps
  const {camera, takePhoto, shots} = nativeFixture(t, {caps:()=>caps})
  await camera.start()
  for (caps of [{}, {fillLightMode:['auto','flash']}, {fillLightMode:['off'],redEyeReduction:'always'}]) {
    assert.equal(await camera.capture(), true)
    assert.equal(shots.at(-1).source, 'preview')
    await camera.flip()
  }
  assert.equal(takePhoto.mock.callCount(), 0)
})

test('unsupported, mislabeled and failed native captures fall back once without repeating hardware shutter attempts', async t => {
  const results = [
    new Blob(['png'], {type:'image/png'}), new Blob(['invalid'], {type:'image/jpeg'}), new Blob([]),
  ]
  const {camera, shots, errors, takePhoto, encode} = nativeFixture(t, {take:async()=>{
    if (results.length) return results.shift()
    throw new Error('private hardware details')
  }})
  await camera.start()
  for (let i=0; i<4; i++) {
    assert.equal(await camera.capture(), true)
    assert.equal(await camera.capture(), true)
    assert.equal(takePhoto.mock.callCount(), i+1)
    await camera.flip()
  }
  assert.equal(encode.mock.callCount(), 8)
  assert.equal(shots.length, 8)
  assert.ok(shots.every(s=>s.source==='preview'))
  assert.deepEqual(errors, [])
})

test('a late capability result cannot fire the shutter after timeout', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const pending = Promise.withResolvers()
  const {camera, shots, takePhoto} = nativeFixture(t, {caps:()=>pending.promise})
  await camera.start()
  const capture = camera.capture()
  t.mock.timers.tick(4500)
  assert.equal(await capture, true)
  pending.resolve({fillLightMode:['off']})
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(takePhoto.mock.callCount(), 0)
  assert.equal(shots.length, 1)
  assert.equal(shots[0].source, 'preview')
})

test('a stalled shutter falls back once and a delayed native result cannot create a duplicate', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const pending = Promise.withResolvers()
  const {camera, shots, takePhoto, jpeg} = nativeFixture(t, {take:()=>pending.promise})
  await camera.start()
  const capture = camera.capture()
  await Promise.resolve()
  assert.equal(takePhoto.mock.callCount(), 1)
  t.mock.timers.tick(4500)
  assert.equal(await capture, true)
  pending.resolve(jpeg)
  assert.equal(await camera.capture(), true)
  assert.equal(takePhoto.mock.callCount(), 1)
  assert.deepEqual(shots.map(s=>s.source), ['preview', 'preview'])
})

test('closing during a native exposure suppresses late saves and additional shutter requests', async t => {
  const pending = Promise.withResolvers()
  const {camera, shots, takePhoto, encode, jpeg} = nativeFixture(t, {take:()=>pending.promise})
  await camera.start()
  const one = camera.capture()
  assert.equal(await camera.capture(), false)
  assert.equal(await camera.flip(), false)
  assert.equal(takePhoto.mock.callCount(), 1)
  camera.close()
  assert.equal(await one, false)
  pending.resolve(jpeg)
  await Promise.resolve()
  assert.equal(shots.length, 0)
  assert.equal(encode.mock.callCount(), 0)
})

test('cancelling before capability checks complete prevents any shutter or fallback and preserves future captures', async t => {
  const pending = Promise.withResolvers()
  const {camera, shots, takePhoto, encode, selected, errors} = nativeFixture(t,{caps:()=>pending.promise})
  await camera.start()
  assert.equal(await camera.capture(AbortSignal.abort()), false)
  assert.equal(selected.length, 0)
  const timer = new AbortController()
  const capture = camera.capture(timer.signal)
  timer.abort()
  assert.equal(await capture, false)
  pending.resolve({fillLightMode:['off']})
  assert.equal(await camera.capture(), true)
  assert.equal(takePhoto.mock.callCount(), 1)
  assert.deepEqual(shots.map(s=>s.source), ['native'])
  assert.equal(encode.mock.callCount(), 0)
  assert.deepEqual(errors, [])
})

test('cancelling during an exposure ignores its result and never takes a replacement frame', async t => {
  const pending = Promise.withResolvers()
  const {camera, shots, jpeg, takePhoto, encode, errors} = nativeFixture(t,{take:()=>pending.promise})
  await camera.start()
  const timer = new AbortController()
  const capture = camera.capture(timer.signal)
  await Promise.resolve()
  assert.equal(takePhoto.mock.callCount(), 1)
  timer.abort()
  assert.equal(await capture, false)
  assert.equal(encode.mock.callCount(), 0)
  assert.equal(shots.length, 0)
  // A subsequent intentional shot can use the preview while the driver is busy.
  assert.equal(await camera.capture(), true)
  assert.equal(takePhoto.mock.callCount(), 1)
  pending.resolve(jpeg)
  await Promise.resolve()
  assert.equal(await camera.capture(), true)
  assert.deepEqual(shots.map(s=>s.source), ['preview','native'])
  assert.deepEqual(errors, [])
})

test('aborted preview encodes release the shutter and ignore late callbacks', async t => {
  const {camera, shots, canvas, errors} = fixture(t)
  await camera.start()
  const timer = new AbortController()
  const original = canvas.toBlob
  let finish
  canvas.toBlob = done => { finish=done }
  const capture = camera.capture(timer.signal)
  await Promise.resolve()
  assert.equal(typeof finish, 'function')
  timer.abort()
  assert.equal(await capture, false)
  assert.equal(canvas.width, 0)
  canvas.toBlob = original
  assert.equal(await camera.capture(), true)
  finish(new Blob(['late'],{type:'image/jpeg'}))
  await Promise.resolve()
  assert.equal(shots.length, 1)
  assert.deepEqual(errors, [])
})

test('burst names stay distinct in one millisecond and failed native saves revoke only their own URL', async t => {
  t.mock.timers.enable({apis:['Date'],now:100})
  const {camera, shots, callbacks, errors, encode} = nativeFixture(t)
  const revoke = t.mock.method(URL,'revokeObjectURL')
  await camera.start()
  for (let i=0; i<5; i++) assert.equal(await camera.capture(), true)
  assert.equal(new Set(shots.map(s=>s.name)).size, 5)
  assert.equal(revoke.mock.callCount(), 0)
  let failedUrl
  callbacks.shot = shot => { failedUrl=shot.url; throw new Error('private details') }
  assert.equal(await camera.capture(), false)
  assert.equal(revoke.mock.callCount(), 1)
  assert.deepEqual(revoke.mock.calls[0].arguments,[failedUrl])
  assert.equal(encode.mock.callCount(), 0)
  assert.doesNotMatch(errors[0],/private/)
})

test('recording uses the local stream, disallows flipping and stops after 60 seconds', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {camera, video, states, recordings, shots} = fixture(t)
  await camera.start()
  assert.equal(camera.record(), true)
  assert.equal(recordings[0].stream, video.srcObject)
  assert.equal(camera.record(), false)
  assert.equal(await camera.flip(), false)
  assert.equal(states.at(-1).recording, true)
  t.mock.timers.tick(60_000)
  assert.equal(recordings[0].state, 'inactive')
  recordings[0].finish()
  assert.match(shots[0].name, /\.webm$/)
  assert.equal(states.at(-1).recording, false)
})

test('stopping a recording does not wait for an outstanding zoom constraint', async t => {
  const {camera, tracks, recordings, shots, states} = fixture(t)
  const {promise, resolve} = Promise.withResolvers()
  await camera.start()
  camera.record()
  const apply = tracks[0].applyConstraints
  tracks[0].applyConstraints = async options => { await promise; await apply(options) }
  const moving = camera.zoom(2)
  assert.equal(camera.stopRecording(), true)
  assert.equal(recordings[0].state, 'inactive')
  recordings[0].finish()
  assert.equal(shots.length, 1)
  resolve()
  assert.equal(await moving, true)
  assert.equal(states.at(-1).recording, false)
  assert.equal(states.at(-1).zoom, 2)
})

test('oversized clips, failed encoders and recorder events after close are discarded', async t => {
  const {camera, errors, recordings, shots} = fixture(t)
  await camera.start()
  camera.record()
  recordings[0].ondataavailable({data: {size: 32 * 1024 * 1024 + 1}})
  assert.equal(recordings[0].state, 'inactive')
  assert.match(errors[0], /32 MB/)
  camera.record()
  recordings[1].onerror()
  assert.equal(recordings[1].state, 'inactive')
  camera.record()
  assert.equal(camera.stopRecording(), true)
  camera.close()
  recordings[2].finish()
  assert.equal(shots.length, 0)
})

test('a stalled encoder frees the camera without accepting a delayed clip', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  const {camera, states, errors, recordings, shots} = fixture(t)
  await camera.start()
  camera.record()
  camera.stopRecording()
  t.mock.timers.tick(10_000)
  assert.equal(states.at(-1).recording, false)
  assert.match(errors[0], /finish the video/)
  assert.equal(camera.record(), true)
  recordings[0].finish()
  assert.equal(shots.length, 0)
  assert.equal(states.at(-1).recording, true)
})
