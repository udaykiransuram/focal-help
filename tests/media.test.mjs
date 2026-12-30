import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Camera} from '../src/remote/media.ts'

function fixture(t) {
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
  return {camera, devices, getStream, calls, tracks, sent, states, errors, shots, recordings, video, canvas, ended}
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
  let finish
  canvas.toBlob = done => { finish = done }
  const capture = camera.capture()
  assert.equal(await camera.capture(), false)
  camera.close()
  finish(new Blob(['too late']))
  assert.equal(await capture, false)
  assert.equal(shots.length, 1)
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
