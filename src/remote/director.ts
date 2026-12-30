export type Scene = 'Product' | 'Portrait' | 'Landscape' | 'Group'
type Point = {x: number, y: number}
export type Reading = {
  tips: string[]
  prompt: string
  /** Center of concentrated detail, relative to the image's top left. */
  target?: Point
  metrics: string[]
}

const framing: Record<Scene, string> = {
  Product: 'Leave a little space around the whole product, including its base.',
  Portrait: 'Try placing the eyes near the upper third with space in the direction of the gaze.',
  Landscape: 'Level the horizon. Try the lower third for more sky or the upper third for more foreground.',
  Group: 'Leave a margin beyond the people at both ends before taking the shot.',
}
const unavailable = 'No live frame available. Wait for the camera preview and try again.'
const percent = (fraction: number) => Math.round(fraction * 100)

// Adjacent-pixel differences locate strong detail without classifying anything.
// Ignore small changes from compression and avoid marking scattered texture.
function detailMap() {
  let weight = 0, sx = 0, sy = 0, squared = 0
  function edge(change: number, x: number, y: number) {
    const strength = Math.abs(change) - 14
    if (strength <= 0) return
    weight += strength
    sx += strength * x
    sy += strength * y
    squared += strength * (x*x + y*y)
  }
  function center(count: number): Point | undefined {
    if (weight < Math.max(24, 0.12 * count)) return
    const x = sx / weight, y = sy / weight
    if (squared / weight - x*x - y*y > 0.13) return
    return {x, y}
  }
  return {edge, center}
}

function reposition({x, y}: Point) {
  if (Math.abs(x - 0.5) > Math.abs(y - 0.5)) {
    if (x < 0.22) return 'Strong detail sits near the left edge. Pan left slightly to give it more room.'
    if (x > 0.78) return 'Strong detail sits near the right edge. Pan right slightly to give it more room.'
  } else {
    if (y < 0.22) return 'Strong detail sits near the top. Tilt up slightly to leave more room above it.'
    if (y > 0.78) return 'Strong detail sits near the bottom. Tilt down slightly to leave more room below it.'
  }
}

export function analyzeFrame(pixels: Uint8ClampedArray, width: number, height: number, scene: Scene): Reading {
  if (typeof scene !== 'string' || !Object.hasOwn(framing, scene)) throw Error('Choose a photo goal.')
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
      !(pixels instanceof Uint8ClampedArray) || pixels.length !== 4 * width * height) throw Error(unavailable)

  let sum = 0, squares = 0, whites = 0
  const count = width * height
  const detail = detailMap()
  const previousRow = new Float32Array(width)
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * 4
      // Live video is opaque. An empty canvas must never be read as a dark scene.
      if (pixels[i + 3] !== 255) throw Error(unavailable)
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      const luma = (2126*r + 7152*g + 722*b) / 10000
      sum += luma
      squares += luma*luma
      if (Math.min(r, g, b) >= 248) whites++
      if (col) detail.edge(luma - previousRow[col - 1], col / width, (row + 0.5) / height)
      if (row) detail.edge(luma - previousRow[col], (col + 0.5) / width, row / height)
      previousRow[col] = luma
    }
  }

  const mean = sum / count
  const brightness = percent(mean / 255)
  const contrast = percent(Math.sqrt(Math.max(0, squares / count - mean * mean)) / 255)
  const white = percent(whites / count)
  const target = detail.center(count)
  const metrics = [`Brightness ${brightness}%`, `Contrast ${contrast}%`, `Near-white ${white}%`]
  const tips: string[] = []
  if (brightness < 3 && contrast < 2) {
    tips.push('The preview is nearly black. Check that the lens is clear and the camera is live.',
      'Add light and check the preview again before framing.')
  } else {
    if (white >= 5) {
      tips.push('Bright areas may be losing detail. Lower exposure slightly and check them again.')
    } else if (brightness < 28) {
      tips.push('The preview is dark. Add soft light or raise exposure a little.')
    } else if (brightness > 80) {
      tips.push('The preview is bright. Try a little less exposure to reveal more detail.')
    } else if (contrast < 8) {
      tips.push('There is little contrast. Try lighting from the side to bring out texture.')
    } else if (contrast >= 30) {
      tips.push('The light is uneven. Try softer light to preserve both shadows and highlights.')
    } else {
      tips.push('Keep this exposure for a test shot and check the brightest areas for detail.')
    }
    const move = target && reposition(target)
    if (move) tips.push(move)
    tips.push(framing[scene])
  }

  // Explicit send is the caller's responsibility. Only a fixed goal and rounded
  // aggregate values belong in the prompt, even when other UI data changes.
  const location = target ? ` Detail center ${percent(target.x)}% from left, ${percent(target.y)}% from top.` : ''
  const prompt = `For a ${scene.toLowerCase()} photo, preview brightness is ${brightness}%, contrast (luma SD) ${contrast}% of full scale, and near-white pixels ${white}%.${location} As a photographer, give two concise tips on light and framing using only these measurements. Do not assume what is in view.`
  return {metrics, tips, prompt, ...(target && {target})}
}

/** Sample one frame on demand. The canvas stays detached and is released immediately. */
export function readFrame(video: HTMLVideoElement, scene: Scene): Reading {
  if (!video || video.readyState < 2 || video.paused || video.ended || video.error ||
      !video.videoWidth || !video.videoHeight || document.hidden) throw Error(unavailable)
  const stream = video.srcObject
  if (stream && 'getVideoTracks' in stream &&
      !stream.getVideoTracks().some(t => t.readyState === 'live' && t.enabled && !t.muted)) throw Error(unavailable)
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 144 / Math.max(video.videoWidth, video.videoHeight))
  const width = canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  const height = canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  let pixels: Uint8ClampedArray | undefined
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error(unavailable)
    ctx.drawImage(video, 0, 0, width, height)
    pixels = ctx.getImageData(0, 0, width, height).data
    return analyzeFrame(pixels, width, height, scene)
  } catch {
    throw Error(unavailable)
  } finally {
    pixels?.fill(0)
    canvas.width = canvas.height = 0
  }
}
