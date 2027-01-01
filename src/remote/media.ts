import {constraints, lensControls, matches, type Adjustment, type LensCapabilities, type LensControls} from './adjustments.ts'

export type Shot = {
  url: string
  type: 'photo' | 'video'
  name: string
  size: number
  blob?: Blob
  source?: 'native' | 'preview'
}
export type Lens = 'user' | 'environment'
export type CameraInfo = LensControls & {
  lens: Lens
  canFlip: boolean
  canRecord: boolean
  recording: boolean
}

type Callbacks = {
  state: (info: CameraInfo) => void
  shot: (shot: Shot) => void
  error: (message: string) => void
  ended: () => void
  track: (track: MediaStreamTrack | null) => Promise<void>
}

const maxBytes = 32 * 1024 * 1024
const maxDuration = 60_000
const finishTimeout = 10_000
let captureNumber = 0

function recordingFormat() {
  if (typeof MediaRecorder === 'undefined') return
  return ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(
    type => MediaRecorder.isTypeSupported?.(type),
  )
}

function cameraError(error: unknown) {
  switch ((error as DOMException | undefined)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is off. Allow camera access in your browser settings and try again.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No available camera was found on this device.'
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy. Close any other app using it and try again.'
    default:
      return 'Couldn’t start the camera. Check your camera settings and try again.'
  }
}

function capabilities(track: MediaStreamTrack): LensCapabilities {
  if (typeof track.applyConstraints !== 'function') return {}
  try { return track.getCapabilities?.() ?? {} } catch { return {} }
}

/** One owner, one local stream. The caller owns object URLs after a successful shot callback. */
export class Camera {
  private video: HTMLVideoElement
  private callbacks: Callbacks
  private stream?: MediaStream
  private info?: CameraInfo
  private caps: LensCapabilities = {}
  private cancelAdjustment?: () => void
  private recorder?: MediaRecorder
  private timer?: ReturnType<typeof setTimeout>
  private cancelStill?: () => void
  private previewOnly = new WeakSet<MediaStreamTrack>()
  private exposing = new WeakSet<MediaStreamTrack>()
  private busy = false
  private closed = false

  constructor(video: HTMLVideoElement, callbacks: Callbacks) {
    this.video = video
    this.callbacks = callbacks
  }

  private fail(message: string) {
    if (!this.closed) this.callbacks.error(message)
    return false
  }

  private update(patch: Partial<CameraInfo>) {
    if (!this.closed && this.info) {
      this.info = {...this.info, ...patch}
      this.callbacks.state({...this.info})
    }
  }

  private lost = () => {
    if (this.closed) return
    this.close()
    this.callbacks.ended()
  }

  private visible() {
    if (this.closed) return false
    if (!globalThis.document?.hidden) return true
    this.lost()
    return false
  }

  private detach() {
    if (!this.stream) return
    this.cancelAdjustment?.()
    for (const track of this.stream.getTracks()) {
      track.removeEventListener('ended', this.lost)
      // Never delay track shutdown waiting for a light setting or its driver.
      if (track.readyState === 'live' && this.info?.torch !== undefined && (this.info.torch || this.cancelAdjustment)) {
        try {
          const off: MediaTrackConstraintSet & {torch:boolean} = {torch:false}
          void track.applyConstraints({advanced:[off]}).catch(() => {})
        } catch { /* Stopping the track releases the camera. */ }
      }
      track.stop()
    }
    if (this.video.srcObject === this.stream) this.video.srcObject = null
    this.stream = undefined
    this.info = undefined
    this.caps = {}
  }

  private async open(lens: Lens, selection: MediaTrackConstraints) {
    if (!this.visible()) return false
    const devices = navigator.mediaDevices
    const stream = await devices.getUserMedia({
      audio: false,
      video: {width: {ideal: 1280}, height: {ideal: 720}, frameRate: {ideal: 24}, ...selection},
    })
    // Permission prompts can outlive the page that initiated the request.
    if (this.closed) {
      for (const track of stream.getTracks()) track.stop()
      return false
    }
    this.stream = stream
    // A permission sheet can resolve after the user has switched tabs. Stop
    // now, before play() or enumerateDevices() can stall in a hidden document.
    if (!this.visible()) return false
    const [track] = stream.getVideoTracks()
    if (!track || track.readyState !== 'live') throw new Error('Camera unavailable')
    track.addEventListener('ended', this.lost)
    this.video.muted = true
    this.video.playsInline = true
    this.video.srcObject = stream
    const [, cameras] = await Promise.all([
      this.video.play(),
      devices.enumerateDevices?.().catch(() => []),
    ])
    if (!this.visible()) return false
    this.caps = capabilities(track)
    const settings = track.getSettings()
    const multiple = (cameras?.filter(d => d.kind === 'videoinput').length ?? 0) > 1
    this.info = {
      ...lensControls(this.caps,settings),
      lens: settings.facingMode === 'user' || settings.facingMode === 'environment' ? settings.facingMode : lens,
      canFlip: (multiple && !!settings.facingMode) ||
        !!(this.caps.facingMode?.includes('user') && this.caps.facingMode.includes('environment')),
      canRecord: !!recordingFormat(),
      recording: false,
    }
    await this.callbacks.track(track)
    if (!this.visible()) return false
    this.update({})
    return true
  }

  async start() {
    if (this.closed || this.busy || this.stream) return false
    if (!navigator.mediaDevices?.getUserMedia) return this.fail('Open Focal over HTTPS in a browser with camera support.')
    this.busy = true
    try {
      return await this.open('environment', {facingMode: {ideal: 'environment'}})
    } catch (error) {
      this.detach()
      return this.fail(cameraError(error))
    } finally {
      this.busy = false
    }
  }

  async flip() {
    if (this.closed || this.busy || this.recorder || !this.info?.canFlip || !this.stream) return false
    const original = this.info.lens
    const id = this.stream.getVideoTracks()[0].getSettings().deviceId
    const other = original === 'user' ? 'environment' : 'user'
    this.busy = true
    try {
      // Mobile browsers may require the old camera to be released first.
      this.detach()
      await this.callbacks.track(null)
      return await this.open(other, {facingMode: {exact: other}})
    } catch {
      this.detach()
      try {
        if (await this.open(original, id ? {deviceId: {exact: id}} : {facingMode: {exact: original}})) {
          this.fail('Couldn’t switch cameras. The original camera is still active.')
        }
      } catch {
        this.lost()
      }
      return false
    } finally {
      this.busy = false
    }
  }

  zoom(value: number) { return this.adjust({zoom:value}) }
  exposure(value: number) { return this.adjust({exposure:value}) }
  torch(on: boolean) { return this.adjust({torch:on}) }
  focus(x: number, y: number) { return this.adjust({focus:{x,y}}) }

  private async adjust(change: Adjustment) {
    if (!this.visible() || this.busy || !this.info || !this.stream) return false
    const [track] = this.stream.getVideoTracks()
    if (track?.readyState !== 'live') return false
    const name = 'zoom' in change ? 'zoom' : 'exposure' in change ? 'exposure' : 'torch' in change ? 'the light' : 'focus'
    const error = 'This camera couldn’t adjust ' + name + '.'
    let timeout: ReturnType<typeof setTimeout> | undefined
    this.busy = true
    try {
      const request = constraints(this.info,track.getSettings(),change)
      if (!request) return false
      const cancelled = new Promise<false>(resolve => {
        this.cancelAdjustment = () => resolve(false)
        // A late hardware command cannot be revoked. Release the track if
        // the driver stalls rather than accept more commands on that lens.
        timeout = setTimeout(this.lost,4500)
      })
      const applied = await Promise.race([cancelled,
        track.applyConstraints({advanced:[request]}).then(() => true, () => false)])
      if (!this.visible() || track.readyState !== 'live') return false
      const actual = track.getSettings()
      if ((request.torch === false && actual.torch === true) ||
          ((request.torch || this.info.torch) && typeof actual.torch !== 'boolean')) {
        this.lost()
        return false
      }
      const verified = applied && matches(request,actual,this.info)
      // Read back actual values even if just one constraint was ignored.
      const {lens,canFlip,canRecord,recording} = this.info
      this.info = {lens,canFlip,canRecord,recording,...lensControls(this.caps,actual)}
      this.update({})
      return verified || this.fail(error)
    } catch {
      if ('torch' in change || this.info?.torch) this.lost()
      else this.update({})
      return this.fail(error)
    } finally {
      clearTimeout(timeout)
      this.cancelAdjustment = undefined
      this.busy = false
    }
  }

  private save(blob: Blob, type: Shot['type'], source?: Shot['source']) {
    if (this.closed) return false
    if (!blob.size) return this.fail('Nothing was captured. Try again.')
    const extension = type === 'photo' ? 'jpg' : blob.type.startsWith('video/mp4') ? 'mp4' : 'webm'
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = 'Focal-' + stamp + '-' + String(++captureNumber).padStart(3,'0') + '.' + extension
    let url: string | undefined
    try {
      url = URL.createObjectURL(blob)
      this.callbacks.shot({url, type, name, size: blob.size, ...(type === 'photo' ? {blob, source} : {})})
      return true
    } catch {
      if (url) URL.revokeObjectURL(url)
      return this.fail('Couldn’t keep the capture on this device. Try again.')
    }
  }

  private async waitForPhoto(signal: AbortSignal | undefined,
    take: (cancelled: () => boolean) => Promise<Blob | null | undefined>) {
    if (signal?.aborted || this.closed) return
    let cancelled = false
    const timeout = new Promise<undefined>(resolve => {
      this.cancelStill = () => { cancelled = true; resolve(undefined) }
    })
    const cancel = this.cancelStill!
    const timer = setTimeout(cancel, 4500)
    signal?.addEventListener('abort', cancel, {once: true})
    try {
      return await Promise.race([take(() => cancelled).catch(() => undefined), timeout])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      this.cancelStill = undefined
    }
  }

  // One hardware exposure at most. If a driver stalls or yields a different
  // format, use the existing preview for this track instead of retrying a shutter.
  private async still(track: MediaStreamTrack, signal?: AbortSignal) {
    if (typeof ImageCapture !== 'function' || 'canvas' in track || this.previewOnly.has(track) || this.exposing.has(track)) return
    const photo = await this.waitForPhoto(signal, async cancelled => {
      const capture = new ImageCapture(track)
      const caps = await capture.getPhotoCapabilities()
      if (cancelled() || !this.visible() || track.readyState !== 'live') return
      // Do not rely on an unknown flash default, or permit a red-eye preflash.
      if (!caps.fillLightMode?.includes('off') || caps.redEyeReduction === 'always') return
      const options: PhotoSettings = {fillLightMode: 'off'}
      if (caps.redEyeReduction === 'controllable') options.redEyeReduction = false
      const width = caps.imageWidth?.max, height = caps.imageHeight?.max
      if (width && height && Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0) {
        options.imageWidth = width
        options.imageHeight = height
      }
      // A physical exposure already in progress cannot be revoked. Ignore its
      // result after cancellation and never overlap it with another exposure.
      this.exposing.add(track)
      let blob: Blob
      try { blob = await capture.takePhoto(options) }
      finally { this.exposing.delete(track) }
      if (cancelled() || blob.type !== 'image/jpeg' || blob.size < 4) return
      const head = new Uint8Array(await blob.slice(0,3).arrayBuffer())
      if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return blob
    })
    if (!photo && !signal?.aborted) this.previewOnly.add(track)
    return photo
  }

  async capture(signal?: AbortSignal) {
    if (signal?.aborted || !this.visible() || this.busy || this.recorder || !this.stream) return false
    const [track] = this.stream.getVideoTracks()
    if (track?.readyState !== 'live') return false
    const {videoWidth, videoHeight, readyState} = this.video
    if (!videoWidth || !videoHeight || readyState < 2) return this.fail('Wait for the live preview, then try again.')
    this.busy = true
    let canvas: HTMLCanvasElement | undefined
    try {
      const original = await this.still(track,signal)
      if (signal?.aborted || !this.visible() || track.readyState !== 'live') return false
      if (original) return this.save(original, 'photo', 'native')
      canvas = document.createElement('canvas')
      canvas.width = this.video.videoWidth
      canvas.height = this.video.videoHeight
      const context = canvas.getContext('2d')
      if (context) {
        context.drawImage(this.video, 0, 0)
        const photo = await this.waitForPhoto(signal,
          () => new Promise<Blob | null>(done => canvas!.toBlob(done, 'image/jpeg', 0.94)))
        if (signal?.aborted || !this.visible() || track.readyState !== 'live') return false
        if (photo?.type === 'image/jpeg') return this.save(photo, 'photo', 'preview')
      }
    } catch { /* Failed draw or encode. Keep the live stream usable. */ }
    finally {
      if (canvas) canvas.width = canvas.height = 0
      this.busy = false
    }
    return this.fail('Couldn’t take the photo. Try again.')
  }

  record() {
    if (this.closed || this.busy || this.recorder || !this.stream) return false
    const mimeType = recordingFormat()
    if (!mimeType) return this.fail('Video recording is unavailable in this browser.')
    try {
      const recorder = new MediaRecorder(this.stream, {mimeType, videoBitsPerSecond: 2_500_000})
      this.recorder = recorder
      const parts: Blob[] = []
      let bytes = 0
      recorder.ondataavailable = event => {
        if (this.recorder !== recorder || !event.data.size) return
        bytes += event.data.size
        if (bytes > maxBytes) {
          this.discardRecording()
          this.fail('This video exceeded 32 MB. Try a shorter clip.')
          return
        }
        parts.push(event.data)
      }
      recorder.onerror = () => {
        if (this.recorder !== recorder) return
        this.discardRecording()
        this.fail('Recording stopped unexpectedly. Try a shorter clip.')
      }
      recorder.onstop = () => {
        if (this.recorder !== recorder) return
        this.discardRecording()
        const type = parts[0]?.type || recorder.mimeType || mimeType
        this.save(new Blob(parts, {type}), 'video')
      }
      recorder.start(1000)
      this.timer = setTimeout(() => this.stopRecording(), maxDuration)
      this.update({recording: true})
      return true
    } catch {
      this.discardRecording()
      return this.fail('Couldn’t start recording on this camera.')
    }
  }

  stopRecording() {
    const recorder = this.recorder
    if (!recorder || recorder.state === 'inactive') return false
    try {
      recorder.stop()
      // A stalled encoder must not leave the host stuck in the recording state.
      if (recorder === this.recorder) {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => {
          if (this.recorder !== recorder) return
          this.discardRecording()
          this.fail('Couldn’t finish the video. Try a shorter clip.')
        }, finishTimeout)
      }
      return true
    } catch {
      this.discardRecording()
      return this.fail('Couldn’t finish recording. Try again.')
    }
  }

  private discardRecording() {
    const recorder = this.recorder
    if (!recorder) return
    clearTimeout(this.timer)
    this.recorder = undefined
    recorder.ondataavailable = recorder.onerror = recorder.onstop = null
    if (recorder.state !== 'inactive') {
      try { recorder.stop() } catch { /* The stream may have ended. */ }
    }
    this.update({recording: false})
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.cancelStill?.()
    this.discardRecording()
    this.detach()
    void this.callbacks.track(null).catch(() => {})
  }
}
