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
      let torch = false
      let exposureCompensation = 0
      let focusMode = 'continuous'
      let point
      let soft
      let timer

      // Downsample only the area away from the focus point. Canvas filters
      // are unavailable on some WebKit versions used by the mobile checks.
      function focusAt({x, y}) {
        if (!soft) {
          const layer = document.createElement('canvas')
          layer.width = canvas.width / 4
          layer.height = canvas.height / 4
          soft = layer.getContext('2d')
        }
        const {width, height} = soft.canvas
        const mask = soft.createRadialGradient(x*width, y*height, 26, x*width, y*height, 100)
        mask.addColorStop(0, 'transparent')
        mask.addColorStop(1, 'rgba(0,0,0,0.88)')
        soft.globalCompositeOperation = 'copy'
        soft.drawImage(canvas, 0, 0, width, height)
        soft.globalCompositeOperation = 'destination-in'
        soft.fillStyle = mask
        soft.fillRect(0, 0, width, height)
        context.drawImage(soft.canvas, 0, 0, canvas.width, canvas.height)
      }

      function paint() {
        // Frame the camera in focal.jpg without stretching its panoramic source.
        // The second lens starts closer, looking across the dial and viewfinder.
        const t = (performance.now() - start) / 1000
        const h = image.naturalHeight * (front ? 0.64 : 0.96) / zoom
        const w = h * canvas.width / canvas.height
        const x = image.naturalWidth * (front ? 0.736 : 0.665) + w * 0.022 * Math.sin(t * 0.83)
        const y = image.naturalHeight * (front ? 0.44 : 0.5) + h * 0.012 * Math.sin(t * 1.11)
        context.drawImage(image, x - w/2, y - h/2, w, h, 0, 0, canvas.width, canvas.height)
        if (point) focusAt(point)
        if (torch || exposureCompensation) {
          context.save()
          if (torch) {
            const light = context.createRadialGradient(480, 270, 0, 480, 270, 570)
            light.addColorStop(0, 'rgba(255,244,219,0.36)')
            light.addColorStop(1, 'rgba(255,244,219,0.02)')
            context.globalCompositeOperation = 'screen'
            context.fillStyle = light
            context.fillRect(0, 0, canvas.width, canvas.height)
          }
          // Approximate exposure in a gamma-encoded image.
          const gain = 2 ** (exposureCompensation / 2.2)
          if (gain > 1) {
            context.globalCompositeOperation = 'lighter'
            context.globalAlpha = gain-1
            context.drawImage(canvas, 0, 0)
          } else if (gain < 1) {
            context.globalCompositeOperation = 'source-over'
            context.globalAlpha = 1-gain
            context.fillStyle = '#000'
            context.fillRect(0, 0, canvas.width, canvas.height)
          }
          context.restore()
        }
      }

      function release() {
        clearInterval(timer)
        track.removeEventListener('ended', release)
        tracks.delete(track)
        torch = false
        point = soft = undefined
        canvas.width = canvas.height = 0
      }

      const lens = front ? 'user' : 'environment'
      const settings = track.getSettings?.bind(track)
      const nativeStop = track.stop.bind(track)
      Object.assign(track, {
        getSettings: () => ({
          width: canvas.width, height: canvas.height, frameRate: 20,
          ...settings?.(), deviceId: 'lab-' + lens, facingMode: lens, zoom,
          ...(!front && {torch, exposureCompensation, focusMode, pointsOfInterest: point ? [{...point}] : []}),
        }),
        getCapabilities: () => ({
          facingMode: ['user', 'environment'], zoom: {min: 1, max: 3, step: 0.1},
          ...(!front && {
            torch: true, exposureCompensation: {min: -2, max: 2, step: 0.5},
            focusMode: ['continuous', 'single-shot'],
          }),
        }),
        async applyConstraints({advanced = []} = {}) {
          if (track.readyState !== 'live') throw new DOMException('Camera stopped.', 'InvalidStateError')
          for (const options of advanced) {
            if (Number.isFinite(options.zoom)) zoom = Math.max(1, Math.min(3, Math.round(options.zoom * 10) / 10))
            // Unsupported advanced constraints can be silently ignored. The
            // application must read back the settings from the current lens.
            if (front) continue
            if (typeof options.torch === 'boolean') torch = options.torch
            if (Number.isFinite(options.exposureCompensation)) {
              exposureCompensation = Math.max(-2, Math.min(2, Math.round(options.exposureCompensation*2) / 2))
            }
            if (['continuous', 'single-shot'].includes(options.focusMode)) focusMode = options.focusMode
            const points = options.pointsOfInterest
            if (Array.isArray(points)) {
              if (!points.length) point = undefined
              else if (points.length === 1 && [points[0]?.x, points[0]?.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
                point = {x: points[0].x, y: points[0].y}
              }
            }
          }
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
