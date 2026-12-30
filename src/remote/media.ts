export type Shot = {url: string; type: 'photo' | 'video'; name: string; size: number}
export type Lens = 'user' | 'environment'
export type CameraInfo = {
  lens: Lens
  canFlip: boolean
  zoom: number
  minZoom: number
  maxZoom: number
  zoomStep: number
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

// Some browsers implement the Media Capture Image zoom extensions ahead of lib.dom.
type ZoomRange = {min: number; max: number; step?: number}
type ZoomSetting = MediaTrackConstraintSet & {zoom: number}

function inspect(track: MediaStreamTrack, lens: Lens, multiple: boolean): CameraInfo {
  const settings = track.getSettings()
  const capabilities: MediaTrackCapabilities & {zoom?: ZoomRange} = track.getCapabilities?.() ?? {}
  const range = capabilities.zoom
  const zoomable = range && Number.isFinite(range.min) && Number.isFinite(range.max)
    && range.min > 0 && range.max > range.min && typeof track.applyConstraints === 'function'
  const minZoom = zoomable ? range.min : 1
  const maxZoom = zoomable ? range.max : 1
  return {
    lens: settings.facingMode === 'user' || settings.facingMode === 'environment' ? settings.facingMode : lens,
    canFlip: (multiple && !!settings.facingMode) ||
      !!(capabilities?.facingMode?.includes('user') && capabilities.facingMode.includes('environment')),
    minZoom, maxZoom,
    zoomStep: zoomable && range.step && range.step > 0 && Number.isFinite(range.step) ? range.step : 0.1,
    zoom: Math.min(maxZoom, Math.max(minZoom, Number.isFinite(settings.zoom) ? settings.zoom! : 1)),
    canRecord: !!recordingFormat(),
    recording: false,
  }
}

/** One owner, one local stream. The caller owns object URLs after a successful shot callback. */
export class Camera {
  private video: HTMLVideoElement
  private callbacks: Callbacks
  private stream?: MediaStream
  private info?: CameraInfo
  private recorder?: MediaRecorder
  private timer?: ReturnType<typeof setTimeout>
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
    for (const track of this.stream.getTracks()) {
      track.removeEventListener('ended', this.lost)
      track.stop()
    }
    if (this.video.srcObject === this.stream) this.video.srcObject = null
    this.stream = undefined
    this.info = undefined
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
    this.info = inspect(track, lens, (cameras?.filter(d => d.kind === 'videoinput').length ?? 0) > 1)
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

  async zoom(value: number) {
    if (this.closed || this.busy || !Number.isFinite(value) || !this.info || !this.stream) return false
    const {minZoom, maxZoom, zoomStep} = this.info
    if (minZoom === maxZoom) return false
    const rounded = minZoom + Math.round((value - minZoom) / zoomStep) * zoomStep
    const zoom = Math.min(maxZoom, Math.max(minZoom, rounded))
    const track = this.stream.getVideoTracks()[0]
    this.busy = true
    try {
      const setting: ZoomSetting = {zoom}
      await track.applyConstraints({advanced: [setting]})
      if (this.closed) return false
      const actual = track.getSettings().zoom
      if (actual === undefined || !Number.isFinite(actual) || actual < minZoom || actual > maxZoom) {
        return this.fail('This camera couldn’t adjust zoom.')
      }
      this.update({zoom: actual})
      // Browsers may silently skip an unsupported advanced constraint.
      if (Math.abs(actual - zoom) > zoomStep) return this.fail('This camera couldn’t adjust zoom.')
      return true
    } catch {
      return this.fail('This camera couldn’t adjust zoom.')
    } finally {
      this.busy = false
    }
  }

  private save(blob: Blob, type: Shot['type']) {
    if (this.closed) return false
    if (!blob.size) return this.fail('Nothing was captured. Try again.')
    const extension = type === 'photo' ? 'jpg' : blob.type.startsWith('video/mp4') ? 'mp4' : 'webm'
    const name = 'Focal-' + new Date().toISOString().replace(/[:.]/g, '-') + '.' + extension
    let url: string | undefined
    try {
      url = URL.createObjectURL(blob)
      this.callbacks.shot({url, type, name, size: blob.size})
      return true
    } catch {
      if (url) URL.revokeObjectURL(url)
      return this.fail('Couldn’t keep the capture on this device. Try again.')
    }
  }

  async capture() {
    if (this.closed || this.busy || !this.stream) return false
    const {videoWidth, videoHeight, readyState} = this.video
    if (!videoWidth || !videoHeight || readyState < 2) return this.fail('Wait for the live preview, then try again.')
    this.busy = true
    const canvas = document.createElement('canvas')
    try {
      canvas.width = videoWidth
      canvas.height = videoHeight
      const context = canvas.getContext('2d')
      if (context) {
        context.drawImage(this.video, 0, 0)
        const photo = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.94))
        if (photo) return this.save(photo, 'photo')
      }
    } catch { /* Failed draw or encode. Keep the live stream usable. */ }
    finally {
      canvas.width = canvas.height = 0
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
    this.discardRecording()
    this.detach()
    void this.callbacks.track(null).catch(() => {})
  }
}
