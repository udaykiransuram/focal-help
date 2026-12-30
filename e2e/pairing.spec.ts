import {devices, expect, test, type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import jsQR from 'jsqr'

// No physical camera, live room or outside STUN/TURN server is involved. Both
// browsers still negotiate real WebRTC and use the same API as the deployed site.
test.use({serviceWorkers: 'block', trace: 'off', screenshot: 'off'})
const button = (page: Page, name: string) => page.getByRole('button', {name, exact: true})
const qr = (page: Page) => page.getByRole('img', {name: 'Pairing QR code'})
const ended = (page: Page) => page.getByRole('heading', {name: 'Session ended'})

type Device = {
  requests: number
  audio: boolean
  frames: number
  zoom: number
  lens: string
  tracks: MediaStreamTrack[]
  peers: RTCPeerConnection[]
}

async function isolate(page: Page, baseURL: string, allowCamera = false) {
  expect(baseURL).toBe('http://127.0.0.1:4181')
  // Mirror the camera device's permission state for ICE discovery. The
  // fixture below replaces getUserMedia on this origin before any page code.
  if (allowCamera) await page.context().grantPermissions(['camera'], {origin:baseURL})
  const signals: string[] = []
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== baseURL) return route.abort('blockedbyclient')
    if (url.pathname === '/api/remote') signals.push(req.postData() || '')
    return route.continue()
  })
  await page.routeWebSocket('**/*', socket => socket.close())
  await page.addInitScript(allow => {
    const device: Device = {requests: 0, audio: false, frames: 0, zoom: 1, lens: '', tracks: [], peers: []}
    Object.assign(window, {fixtureDevice: device})
    const NativePeer = window.RTCPeerConnection
    if (NativePeer) {
      window.RTCPeerConnection = class extends NativePeer {
        constructor(config?: RTCConfiguration) {
          super({...config, iceServers: []})
          device.peers.push(this)
        }
      }
    }
    Object.defineProperty(navigator, 'mediaDevices', {configurable:true, value:{
      enumerateDevices: async () => ['front', 'back'].map(deviceId => ({kind:'videoinput', deviceId})),
      async getUserMedia(constraints: MediaStreamConstraints) {
        device.requests++
        device.audio ||= !!constraints.audio
        if (!allow) throw new DOMException('Test denial', 'NotAllowedError')
        const video = constraints.video as MediaTrackConstraints
        const mode = video.facingMode as {exact?: string}
        const front = mode?.exact === 'user'
        device.lens = front ? 'user' : 'environment'
        device.zoom = 1
        const canvas = document.createElement('canvas')
        canvas.width = 320
        canvas.height = 240
        const ctx = canvas.getContext('2d')!
        const stream = canvas.captureStream(15)
        const [track] = stream.getVideoTracks()
        device.tracks.push(track)
        const paint = () => {
          if (track.readyState === 'ended') return
          ctx.fillStyle = front ? 'lime' : 'red'
          ctx.fillRect(0, 0, 160, 240)
          ctx.fillStyle = 'blue'
          ctx.fillRect(160, 0, 160, 240)
          ctx.fillStyle = 'white'
          ctx.fillRect((device.frames++ * 11) % 320, 0, 24, 24)
          setTimeout(paint, 70)
        }
        paint()
        const settings = track.getSettings.bind(track)
        Object.assign(track, {
          getSettings: () => ({...settings(), facingMode:device.lens, deviceId:front ? 'front' : 'back', zoom:device.zoom}),
          getCapabilities: () => ({zoom:{min:1, max:4, step:0.1}}),
          applyConstraints: async ({advanced}: {advanced: {zoom:number}[]}) => {device.zoom = advanced[0].zoom},
        })
        return stream
      },
    }})
  }, allowCamera)
  return signals
}

function state(page: Page) {
  return page.evaluate(() => {
    const {requests, audio, lens, frames, zoom, tracks, peers} = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
    return {
      requests, audio, lens, frames, zoom,
      live: tracks.filter(t => t.readyState === 'live').length,
      sending: peers.some(p => p.getSenders().some(s => s.track?.readyState === 'live')),
      open: peers.filter(p => p.signalingState !== 'closed').length,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }
  })
}

// Read the rendered pixels rather than trusting a link in React state.
async function scan(page: Page) {
  await expect(qr(page)).toBeVisible({timeout: 15_000})
  const {width, height, bytes} = await qr(page).evaluate((canvas: HTMLCanvasElement) => {
    const {width, height} = canvas
    const {data} = canvas.getContext('2d')!.getImageData(0, 0, width, height)
    let binary = ''
    for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
    return {width, height, bytes:btoa(binary)}
  })
  const code = jsQR(new Uint8ClampedArray(Buffer.from(bytes, 'base64')), width, height)
  expect(code, 'The invitation should scan').toBeTruthy()
  const invite = new URL(code!.data)
  expect(invite.origin).toBe(new URL(page.url()).origin)
  expect(invite.pathname + invite.search).toBe('/')
  expect(invite.hash).toMatch(/^#remote\/join\/[\w-]{22}\/[\w-]{43}$/)
  return invite
}

async function previewColor(page: Page) {
  return page.getByLabel('Live camera preview', {exact:true}).evaluate((video: HTMLVideoElement) => {
    if (!video.videoWidth || video.readyState < 2) return ''
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 24
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(video, 0, 0, 32, 24)
    const [r, g] = ctx.getImageData(8, 12, 1, 1).data
    return r > 170 && g < 80 ? 'red' : g > 170 && r < 80 ? 'green' : ''
  })
}

async function save(page: Page, name: string) {
  const target = button(page, name).or(page.getByRole('link', {name, exact:true}))
  await expect(target).toBeVisible()
  const waiting = page.waitForEvent('download', {timeout: 8_000})
  await target.click()
  const download = await waiting
  const bytes = await readFile(await download.path())
  expect(bytes.length).toBeGreaterThan(100)
  return bytes
}

for (const approve of [false, true]) {
  test(approve ? 'QR handshake, live mobile preview, zoom, lens switch, photo, video and teardown'
    : 'declining a controller never sends any camera track', async ({page:host, browser, baseURL}) => {
    test.setTimeout(60_000)
    const context = await browser.newContext({...devices['Pixel 5'], serviceWorkers:'block'})
    try {
      const guest = await context.newPage()
      const hostSignals = await isolate(host, baseURL!, true)
      const guestSignals = await isolate(guest, baseURL!)
      await host.goto('/#remote')
      await button(host, 'Start camera').click()
      const invite = await scan(host)
      await guest.goto(invite.href)
      await expect(button(guest, 'Connect to camera')).toBeVisible()
      expect(guestSignals).toEqual([])
      await button(guest, 'Connect to camera').tap()
      const shown = guest.getByTestId('pair-code')
      await expect(shown).toHaveText(/^(?:\d\s*){6}$/, {timeout:15_000})
      const code = (await shown.innerText()).replace(/\s/g, '')
      const input = host.getByLabel('Controller code', {exact:true})
      await input.fill(code === '000000' ? '111111' : '000000')
      await expect(button(host, 'Allow control')).toBeDisabled()
      expect(await state(host)).toMatchObject({audio:false, live:1, sending:false})
      expect(await state(guest)).toMatchObject({requests:0, live:0})
      const key = invite.hash.split('/').at(-1)!
      for (const signal of [...hostSignals, ...guestSignals]) {
        expect(signal.includes(key)).toBe(false)
        expect(signal).not.toMatch(/a=candidate:|a=fingerprint:|a=ice-pwd:|m=video /)
      }
      if (!approve) {
        await button(host, 'Decline').click()
      } else {
        await input.fill(code)
        await button(host, 'Allow control').click()
        await expect.poll(() => previewColor(guest), {timeout:10_000}).toBe('red')
        expect(await state(guest)).toMatchObject({requests:0, overflow:0})
        await button(guest, 'Composition grid').tap()
        const grid = await guest.locator('.rc-grid').boundingBox()
        expect(grid!.width / grid!.height).toBeCloseTo(4/3, 1)
        const zoom = guest.getByRole('slider', {name:/zoom/i})
        await zoom.press('ArrowRight')
        await expect.poll(async () => (await state(host)).zoom).toBeGreaterThan(1)
        await button(guest, 'Flip camera').tap()
        await expect.poll(() => previewColor(guest), {timeout:10_000}).toBe('green')
        expect(await state(host)).toMatchObject({requests:2, audio:false, lens:'user', live:1})
        await button(guest, 'Take photo').tap()
        const photo = await save(host, 'Save photo')
        expect(photo.readUInt16BE()).toBe(0xffd8)
        await button(guest, 'Start recording').tap()
        await expect(button(guest, 'Stop recording')).toBeVisible()
        const first = (await state(host)).frames
        await expect.poll(async () => (await state(host)).frames).toBeGreaterThan(first + 15)
        await button(guest, 'Stop recording').tap()
        const clip = await save(host, 'Save video')
        const webm = clip.readUInt32BE() === 0x1a45dfa3
        const mp4 = clip.toString('ascii', 4, 8) === 'ftyp'
        expect(webm || mp4).toBe(true)
        await button(guest, 'End session').tap()
      }
      if (approve) {
        await expect(ended(host)).toBeVisible()
        await host.getByRole('link',{name:'Help Center',exact:true}).last().click()
        await button(host,'Stay and save').click()
        await expect(host.getByRole('link',{name:'Save photo'})).toBeVisible()
        await expect(host).toHaveURL(/#remote$/)
      }
      for (const page of [host, guest]) {
        await expect(ended(page)).toBeVisible({timeout:10_000})
        await expect.poll(() => state(page)).toMatchObject({live:0, open:0})
        expect((await page.pageErrors()).map(e => e.name)).toEqual([])
      }
      if (approve) {
        await host.getByRole('link',{name:'Help Center',exact:true}).last().click()
        await button(host,'Clear and leave').click()
        await expect(host.getByRole('combobox',{name:'Search help articles'})).toBeVisible()
      }
    } finally {
      await context.close()
    }
  })
}
