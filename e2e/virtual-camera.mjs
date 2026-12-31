// The lab owns these documents. Never consult or fall back to real media devices.
export function installCamera(source, role) {
  const tracks = new Set()
  let closed = false

  function close() {
    closed = true
    for (const track of tracks) track.stop()
    window.removeEventListener('pagehide', close)
  }

  const devices = {
    async enumerateDevices() {
      if (closed || role !== 'camera') return []
      return ['environment', 'user'].map(lens => ({
        kind: 'videoinput', deviceId: 'lab-' + lens, label: 'Virtual ' + lens,
      }))
    },
    async getUserMedia({audio, video} = {}) {
      if (role !== 'camera' || !video || audio) {
        throw new DOMException('Only virtual camera video is available.', 'NotAllowedError')
      }
      if (closed || !/^data:image\/(jpeg|png|webp);base64,/i.test(source)) {
        throw new DOMException('The virtual photo is unavailable.', 'NotFoundError')
      }
      const mode = video.facingMode
      const front = video.deviceId?.exact === 'lab-user' ||
        (mode?.exact ?? mode?.ideal ?? mode) === 'user'
      const image = new Image()
      image.src = source
      await image.decode()
      if (closed) throw new DOMException('The lab has closed.', 'AbortError')

      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const context = canvas.getContext('2d', {alpha: false})
      if (!context || !canvas.captureStream) {
        throw new DOMException('Canvas video is unavailable.', 'NotSupportedError')
      }
      const stream = canvas.captureStream(20)
      const [track] = stream.getVideoTracks()
      const start = performance.now()
      let zoom = 1
      let timer

      function paint() {
        // Frame the camera in focal.jpg without stretching its panoramic source.
        // The second lens starts closer, looking across the dial and viewfinder.
        const t = (performance.now() - start) / 1000
        const h = image.naturalHeight * (front ? 0.64 : 0.96) / zoom
        const w = h * canvas.width / canvas.height
        const x = image.naturalWidth * (front ? 0.736 : 0.665) + w * 0.022 * Math.sin(t * 0.83)
        const y = image.naturalHeight * (front ? 0.44 : 0.5) + h * 0.012 * Math.sin(t * 1.11)
        context.drawImage(image, x - w/2, y - h/2, w, h, 0, 0, canvas.width, canvas.height)
      }

      function release() {
        clearInterval(timer)
        track.removeEventListener('ended', release)
        tracks.delete(track)
        canvas.width = canvas.height = 0
      }

      const lens = front ? 'user' : 'environment'
      const settings = track.getSettings?.bind(track)
      const nativeStop = track.stop.bind(track)
      Object.assign(track, {
        getSettings: () => ({
          width: canvas.width, height: canvas.height, frameRate: 20,
          ...settings?.(), deviceId: 'lab-' + lens, facingMode: lens, zoom,
        }),
        getCapabilities: () => ({
          facingMode: ['user', 'environment'], zoom: {min: 1, max: 3, step: 0.1},
        }),
        async applyConstraints({advanced = []} = {}) {
          if (track.readyState !== 'live') throw new DOMException('Camera stopped.', 'InvalidStateError')
          const requested = advanced.find(c => Number.isFinite(c.zoom))?.zoom
          if (requested === undefined) return
          zoom = Math.max(1, Math.min(3, Math.round(requested * 10) / 10))
          paint()
        },
        // Explicit stop() does not emit the track's ended event.
        stop() {
          nativeStop()
          release()
        },
      })
      tracks.add(track)
      track.addEventListener('ended', release)
      paint()
      timer = setInterval(paint, 50)
      return stream
    },
  }

  Object.defineProperty(navigator, 'mediaDevices', {value: devices, configurable: true})
  window.addEventListener('pagehide', close)
  return close
}
