import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyzeFrame, readFrame} from '../src/remote/director.ts'

function frame(width, height, sample) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = sample(x, y)
    pixels.set([c, c, c, 255], (y * width + x) * 4)
  }
  return pixels
}

test('brightness uses weighted luma, contrast uses deviation and near-white requires all channels', () => {
  const halves = analyzeFrame(frame(8, 5, x => x < 4 ? 0 : 255), 8, 5, 'Portrait')
  assert.deepEqual(halves.metrics, ['Brightness 50%', 'Contrast 50%', 'Near-white 50%'])
  assert.match(halves.tips[0], /Lower exposure/)
  const red = analyzeFrame(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1, 'Group')
  assert.deepEqual(red.metrics, ['Brightness 21%', 'Contrast 0%', 'Near-white 0%'])
  assert.match(red.tips[0], /dark/)
})

test('an opaque black preview prompts a lens check, uniform or noisy frames have no invented target', () => {
  const black = analyzeFrame(frame(10, 10, () => 0), 10, 10, 'Product')
  assert.match(black.tips[0], /lens/)
  assert.equal(black.target, undefined)
  const flat = analyzeFrame(frame(10, 10, x => 120 + x % 2), 10, 10, 'Landscape')
  assert.match(flat.tips[0], /little contrast/)
  assert.equal(flat.target, undefined)
  const scattered = analyzeFrame(frame(32, 32, (x,y) => (x+y)%2 ? 180 : 20), 32, 32, 'Group')
  assert.equal(scattered.target, undefined)
})

test('the detail marker follows localized edges along either axis in image coordinates', () => {
  for (const direction of ['left','right','top','bottom']) {
    const pixels = frame(10, 10, (x,y) => {
      const [u,v] = ['left','right'].includes(direction) ? [x,y] : [y,x]
      return (['left','top'].includes(direction) ? u < 2 : u >= 8) && v >= 3 && v < 7 ? 210 : 80
    })
    const {target, tips} = analyzeFrame(pixels, 10, 10, 'Product')
    const {x,y} = target
    assert.equal(Math.round(x*100), direction === 'left' ? 15 : direction === 'right' ? 85 : 50)
    assert.equal(Math.round(y*100), direction === 'top' ? 15 : direction === 'bottom' ? 85 : 50)
    assert.ok(tips.some(tip => tip.includes(direction)))
    assert.equal(tips.length, 3)
  }
})

test('only allowlisted goals and rounded summary values reach the short photography prompt', () => {
  const pixels = frame(10, 10, x => x < 2 ? 255 : 65)
  const before = pixels.slice()
  const suggestions = new Set()
  for (const scene of ['Product', 'Portrait', 'Landscape', 'Group']) {
    const reading = analyzeFrame(pixels, 10, 10, scene)
    assert.deepEqual(reading, analyzeFrame(pixels, 10, 10, scene))
    assert.deepEqual(Object.keys(reading).sort(), ['metrics','prompt','target','tips'])
    assert.ok(reading.tips.length >= 2 && reading.tips.length <= 3)
    suggestions.add(reading.tips.at(-1))
    assert.ok(reading.prompt.length <= 360)
    assert.ok(reading.prompt.includes(scene.toLowerCase()))
    assert.match(reading.prompt, /near-white pixels 20%.*20% from left, 50% from top.*two concise tips/)
    assert.doesNotMatch(reading.prompt, /data:|https?:|blob:|\d{4}|@|tpk_|\[|\{/i)
  }
  assert.deepEqual(pixels, before)
  assert.equal(suggestions.size, 4)
  for (const unsafe of ['__proto__', 'Product https://test.invalid', ['Product'], null]) {
    assert.throws(() => analyzeFrame(pixels, 10, 10, unsafe), /photo goal/)
  }
})

test('rejects unready, transparent or malformed frames without exposing browser error details', () => {
  for (const [w,h] of [[0,0], [2,2], [-1,-1], [0.5,2], [1,1]]) {
    assert.throws(() => analyzeFrame(new Uint8ClampedArray(4), w, h, 'Group'), /No live frame/)
  }
  assert.throws(() => readFrame({readyState: 1, videoWidth: 640, videoHeight: 480}, 'Group'), /No live frame/)
})

test('one detached low-resolution sample is cleared after success and failure, with no network calls', t => {
  const video = {readyState: 3, videoWidth: 1080, videoHeight: 1920}
  const pixels = frame(81, 144, () => 180)
  const draws = []
  const ctx = {drawImage: (...args) => draws.push(args), getImageData: () => ({data: pixels})}
  const canvas = {getContext: () => ctx}
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document)
  globalThis.document = {createElement: type => {
    assert.equal(type, 'canvas')
    return canvas
  }}
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network call'))
  assert.equal(readFrame(video, 'Group').metrics[0], 'Brightness 71%')
  assert.deepEqual(draws, [[video, 0, 0, 81, 144]])
  assert.ok(pixels.every(n => n === 0))
  assert.equal(canvas.width + canvas.height, 0)
  ctx.getImageData = () => { throw Error('https://private.invalid') }
  assert.throws(() => readFrame(video, 'Group'), /^Error: No live frame available\..*try again\.$/)
  assert.equal(canvas.width + canvas.height, 0)
  assert.throws(() => readFrame({...video, srcObject: {getVideoTracks: () => []}}, 'Group'), /No live frame/)
  assert.equal(draws.length, 2)
  assert.equal(network.mock.callCount(), 0)
})
