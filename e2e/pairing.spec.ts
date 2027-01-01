import {devices, expect, test, type Page, type Request} from '@playwright/test'
import {installDirectorWallet, walletRoles} from './director-wallet.ts'
import {interruptInvitation, verifyRecovery} from './invitation-fault.ts'
import {readFile} from 'node:fs/promises'
import jsQR from 'jsqr'

// By default both peers stay on localhost. A deliberate production check uses
// four short-lived rooms and TURN traffic but only synthetic camera frames.
// FOCAL_TURN_TEST=1 npm run test:e2e -- e2e/pairing.spec.ts --project=desktop
const relay = process.env.FOCAL_TURN_TEST === '1'
const origin = relay ? 'https://focal-help.vercel.app' : 'http://127.0.0.1:4181'
test.use({baseURL:origin, serviceWorkers:'block', trace:'off', screenshot:'off', video:'off'})
const button = (page: Page, name: string) => page.getByRole('button', {name, exact: true})
const qr = (page: Page) => page.getByRole('img', {name: 'Pairing QR code'})
const ended = (page: Page) => page.getByRole('heading', {name: 'Session ended'})
const photos = (page: Page) => page.getByRole('link', {name:'Save photo', exact:true})

type Device = {
  requests: number
  audio: boolean
  frames: number
  copied?: string
  zoom: number
  lens: string
  tracks: MediaStreamTrack[]
  peers: RTCPeerConnection[]
}

async function isolate(page: Page, baseURL: string, allowCamera = false) {
  expect(baseURL).toBe(origin)
  // Only local ICE discovery needs simulated permission. The deployed site
  // never receives permission to access any physical device.
  if (allowCamera && !relay) await page.context().grantPermissions(['camera'], {origin:baseURL})
  const signals: string[] = []
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== baseURL || url.pathname.startsWith('/_vercel/')) return route.abort('blockedbyclient')
    if (url.pathname === '/api/remote') signals.push(req.postData() || '')
    else if (req.method() !== 'GET' && req.method() !== 'HEAD') return route.abort('blockedbyclient')
    return route.continue()
  })
  await page.routeWebSocket('**/*', socket => socket.close())
  await page.addInitScript(({allow, relay}) => {
    const device: Device = {requests: 0, audio: false, frames: 0, zoom: 1, lens: '', tracks: [], peers: []}
    Object.assign(window, {fixtureDevice: device})
    // Keep both halves of a private exchange out of the system clipboard.
    Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async (text: string) => {device.copied = text},
    }})
    const NativePeer = window.RTCPeerConnection
    if (NativePeer) {
      const settings = (config: RTCConfiguration = {}): RTCConfiguration =>
        relay ? {...config, iceTransportPolicy:'relay'} : {...config, iceServers:[]}
      window.RTCPeerConnection = class extends NativePeer {
        constructor(config?: RTCConfiguration) {
          super(settings(config))
          device.peers.push(this)
        }
        setConfiguration(config?: RTCConfiguration) {
          super.setConfiguration(settings(config))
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
  }, {allow:allowCamera, relay})
  return signals
}

// Use the mobile lab's rear lens only for this local check. Replace the
// basic color-bar camera after navigation and before requesting a stream.
async function installLensLab(host: Page) {
  const {installCamera} = await import(new URL('./virtual-camera.mjs', import.meta.url).href)
  const image = 'data:image/jpeg;base64,' + (await readFile(new URL('../public/focal.jpg', import.meta.url))).toString('base64')
  await host.evaluate('void (' + installCamera.toString() + ')(' + JSON.stringify(image) + ',"camera")')
  await host.evaluate(() => {
    const device = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
    const open = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = async options => {
      device.requests++
      device.audio ||= !!options?.audio
      const stream = await open(options)
      device.tracks.push(...stream.getVideoTracks())
      return stream
    }
  })
}

function lensSettings(host: Page) {
  return host.evaluate(() => {
    const {tracks} = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
    const {zoom, torch, exposureCompensation} = tracks.at(-1)!.getSettings() as MediaTrackSettings & {exposureCompensation?:number}
    return {zoom, torch, exposureCompensation}
  })
}

function previewTime(guest: Page) {
  return guest.getByLabel('Live camera preview', {exact:true})
    .evaluate((video: HTMLVideoElement) => video.readyState >= 2 ? video.currentTime : 0)
}

// Inspect the selected transport on each end. Gathering an unused relay
// candidate would not prove that the session actually went through TURN.
// Only aggregate counts cross the browser boundary.
async function relayCount(page: Page) {
  return page.evaluate(async () => {
    const {peers} = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
    let count = 0
    for (const peer of peers) {
      const stats = await peer.getStats()
      for (const transport of stats.values()) {
        if (transport.type !== 'transport' || !transport.selectedCandidatePairId) continue
        const pair = stats.get(transport.selectedCandidatePairId)
        const candidate = stats.get(pair?.localCandidateId)
        if (pair?.state !== 'succeeded' || candidate?.candidateType !== 'relay') return 0
        count++
      }
    }
    return count
  })
}

function state(page: Page) {
  return page.evaluate(() => {
    const {requests, audio, lens, frames, zoom, tracks, peers} = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
    const sender=peers.flatMap(p => p.getSenders()).find(s => s.track?.readyState==='live')
    const encodings=sender?.getParameters().encodings
    return {
      requests, audio, lens, frames, zoom,
      live: tracks.filter(t => t.readyState === 'live').length,
      sending: !!sender,
      previewLimited: !!encodings?.length && encodings.every(e => (e.maxFramerate??Infinity)<=24)
        && encodings.reduce((n,e)=>n+(e.maxBitrate??Infinity),0)<=1_200_000,
      open: peers.filter(p => p.signalingState !== 'closed').length,
      overflow: document.documentElement.scrollWidth - innerWidth,
    }
  })
}

function checkedInvite(text: string) {
  const invite = new URL(text)
  expect(invite.origin === origin && invite.pathname + invite.search === '/remote'
    && /^#join\/[\w-]{22}\/[\w-]{43}$/.test(invite.hash)).toBe(true)
  return invite
}

async function copy(page: Page, name: 'Copy link' | 'Copy code') {
  if (name === 'Copy link') await invitationReady(page,button(page,name))
  await button(page, name).click({timeout: relay ? 45_000 : 15_000})
  return page.evaluate(() => {
    const {fixtureDevice} = window as Window & {fixtureDevice?:Device}
    const text = fixtureDevice!.copied
    delete fixtureDevice!.copied
    return text ?? ''
  })
}

// Simulate switching to a messaging app and back without sending anything.
async function brieflyBackground(page: Page) {
  await page.evaluate(async () => {
    Object.defineProperties(document, {
      hidden: {configurable:true, value:true},
      visibilityState: {configurable:true, value:'hidden'},
    })
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise(resolve => setTimeout(resolve, 150))
    Reflect.deleteProperty(document, 'hidden')
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
}

// Report an early setup failure immediately instead of timing out on a
// QR canvas or link that can no longer appear.
async function invitationReady(page: Page, target: ReturnType<typeof qr>) {
  await target.or(ended(page)).first().waitFor({timeout:relay ? 45_000 : 15_000})
  if (await ended(page).isVisible()) throw new Error('Invitation setup ended')
}

// Read the rendered pixels rather than trusting a link in React state.
async function scan(page: Page) {
  await invitationReady(page,qr(page))
  const {width, height, bytes} = await qr(page).evaluate((canvas: HTMLCanvasElement) => {
    const {width, height} = canvas
    const {data} = canvas.getContext('2d')!.getImageData(0, 0, width, height)
    let binary = ''
    for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
    return {width, height, bytes:btoa(binary)}
  })
  const code = jsQR(new Uint8ClampedArray(Buffer.from(bytes, 'base64')), width, height)
  expect(Boolean(code), 'The invitation should scan').toBe(true)
  return checkedInvite(code!.data)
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
  // The album presents its newest capture first.
  const target = button(page, name).or(page.getByRole('link', {name, exact:true})).first()
  await expect(target).toBeVisible()
  const [download] = await Promise.all([page.waitForEvent('download', {timeout: 8_000}), target.click()])
  const bytes = await readFile(await download.path())
  expect(bytes.length).toBeGreaterThan(100)
  return bytes
}

async function startTimer(host: Page, guest: Page) {
  const start = button(guest, 'Start 3s timer')
  if (!await start.isVisible()) await button(guest, 'Timer').tap()
  await start.tap()
  for (const page of [host, guest]) {
    await expect(page.getByTestId('countdown')).toBeVisible()
    await expect(button(page, 'Cancel timer')).toBeVisible()
  }
}

async function expandController(host: Page, guest: Page, stage: (name:string) => void) {
  stage('opening the controller when native full screen is denied')
  await guest.evaluate(() => {
    Element.prototype.requestFullscreen = async () => {throw new DOMException('Test denial', 'NotAllowedError')}
  })
  const expanded = guest.locator('.rc-expanded')
  const enter = button(guest, 'Enter full screen')
  await enter.tap()
  await expect(expanded).toBeVisible()
  await expect(expanded).toHaveRole('dialog')
  expect(await guest.evaluate(() => !!document.fullscreenElement)).toBe(false)
  await expect(host.locator('.rc-expanded')).toHaveCount(0)
  stage('leaving full screen with Escape and reopening it')
  await guest.keyboard.press('Escape')
  await expect(expanded).toHaveCount(0)
  await expect(enter).toBeFocused()
  await enter.tap()
  await expect(expanded).toBeVisible()
  await expect(host.locator('.rc-expanded')).toHaveCount(0)
  expect(await state(guest)).toMatchObject({requests:0, overflow:0})

  // Read back actual track settings on the opposite page after every tap.
  const control = (name:string) => expanded.getByRole('button', {name, exact:true})
  stage('blocking shutter and light during a brief network interruption')
  const restore = await guest.evaluateHandle(() => {
    const peer = (window as Window & {fixtureDevice?:Device}).fixtureDevice!.peers.at(-1)!
    // The channel stays open. An accidental send would reach the other page.
    Object.defineProperty(peer, 'iceConnectionState', {configurable:true, value:'disconnected'})
    peer.dispatchEvent(new Event('iceconnectionstatechange'))
    return () => {
      Reflect.deleteProperty(peer, 'iceConnectionState')
      peer.dispatchEvent(new Event('iceconnectionstatechange'))
    }
  })
  await control('Take photo').tap()
  await expect(expanded.getByRole('alert')).toContainText('Wait for the connection to recover')
  await control('Torch').tap()
  await restore.evaluate(reconnect => reconnect())
  stage('zooming and lighting the remote lens in full screen')
  expect(await lensSettings(host)).toEqual({zoom:1, torch:false, exposureCompensation:0})
  await control('Zoom to 2×').tap()
  await expect.poll(() => lensSettings(host)).toMatchObject({zoom:2, torch:false})
  await expect(photos(host)).toHaveCount(0)
  await control('Torch').tap()
  await expect.poll(() => lensSettings(host)).toMatchObject({zoom:2, torch:true})
  await expect(control('Torch')).toHaveAttribute('aria-pressed', 'true')
  stage('adjusting and resetting exposure without losing zoom or torch')
  await control('Exposure').tap()
  const exposure = expanded.getByRole('slider', {name:'Exposure compensation', exact:true})
  await exposure.press('ArrowRight')
  await expect.poll(() => lensSettings(host)).toEqual({zoom:2, torch:true, exposureCompensation:0.5})
  await control('Reset exposure').tap()
  await expect.poll(() => lensSettings(host)).toEqual({zoom:2, torch:true, exposureCompensation:0})
  if (await exposure.isVisible()) await control('Exposure').tap()
}

async function loseController(host: Page, guest: Page, stage: (name:string) => void) {
  stage('starting a remote timer before losing controller messages')
  // The synthetic camera encodes stills through canvas. Catch even a shot
  // that was started but then discarded before it could reach the album.
  const shutter = await host.evaluateHandle(() => {
    const count = {shots:0}
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (args[1] === 'image/jpeg') count.shots++
      encode.apply(this, args)
    }
    return count
  })
  const loss = await guest.evaluateHandle(() => {
    const status = {silent:false, dropped:0, lastSent:0}
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, packet:unknown) {
      if (this.label === 'focal-remote-v1') {
        if (status.silent) {
          if (this.readyState === 'open') status.dropped++
          return
        }
        // The first tick proves that the camera has accepted the plan.
        // Keep ICE, video and inbound messages flowing throughout the fault.
        if (typeof packet === 'string' && JSON.parse(packet).kind === 'plan') {
          this.addEventListener('message', ({data}) => {
            if (typeof data === 'string' && JSON.parse(data).kind === 'tick') status.silent = true
          }, {capture:true})
        }
        status.lastSent = performance.now()
      }
      Reflect.apply(send, this, [packet])
    }
    return status
  })
  await startTimer(host, guest)
  expect(await loss.evaluate(s => s.silent)).toBe(true)
  expect(await state(guest)).toMatchObject({open:1})
  expect(await state(host)).toMatchObject({open:1, live:1, sending:true})

  stage('preventing an unattended photo after the controller goes silent')
  await host.waitForTimeout(3_200)
  expect(await shutter.evaluate(s => s.shots)).toBe(0)
  await expect(photos(host)).toHaveCount(0)

  stage('releasing the camera and both peers within 12 seconds of the last controller packet')
  const elapsed = () => loss.evaluate(s => performance.now() - s.lastSent)
  await expect.poll(() => Promise.all([state(host), state(guest)]), {
    timeout:Math.max(1, 12_000 - await elapsed()), intervals:[100, 200],
  }).toMatchObject([{live:0, open:0}, {open:0}])
  expect(await elapsed()).toBeLessThanOrEqual(12_000)
  expect(await loss.evaluate(s => s.dropped)).toBeGreaterThan(0)
  expect(await shutter.evaluate(s => s.shots)).toBe(0)
  await expect(photos(host)).toHaveCount(0)
}

async function exerciseTools(host: Page, guest: Page, stage: (name:string) => void) {
  stage('staying connected after tapping a navigation link')
  await guest.getByRole('link', {name:'Help Center',exact:true}).tap()
  await button(guest, 'Stay connected').tap()
  await expect(button(guest, 'End session')).toBeVisible()

  stage('cancelling the controller timer from the camera')
  await startTimer(host, guest)
  await button(host, 'Cancel timer').click()
  for (const page of [host, guest]) await expect(page.getByTestId('countdown')).toBeHidden()
  // Let the original deadline pass to catch a stale timer taking a photo.
  await host.waitForTimeout(3_200)
  await expect(photos(host)).toHaveCount(0)

  stage('reviewing a command without executing it')
  await button(guest, 'Command').tap()
  await guest.getByLabel('Camera command', {exact:true}).fill('Zoom to 2x and take 3 photos in 3 seconds')
  await button(guest, 'Review command').tap()
  await expect(button(guest, 'Run command')).toBeEnabled()
  for (const page of [host, guest]) await expect(page.getByTestId('countdown')).toBeHidden()
  expect((await state(host)).zoom).toBe(1)
  await expect(photos(host)).toHaveCount(0)

  stage('running the synchronized three-photo countdown')
  await button(guest, 'Run command').tap()
  for (const page of [host, guest]) await expect(page.getByTestId('countdown')).toBeVisible()
  await expect.poll(async () => (await state(host)).zoom).toBe(2)
  await expect(photos(host)).toHaveCount(3, {timeout:10_000})
  for (const page of [host, guest]) await expect(page.getByTestId('countdown')).toBeHidden()

  stage('declining an original photo transfer')
  const request = button(guest, 'Request original')
  await request.tap()
  await expect(button(host, 'Send original')).toBeVisible()
  await expect(photos(guest)).toHaveCount(0)
  await button(host, 'Decline transfer').click()
  await expect(button(host, 'Send original')).toBeHidden()
  await expect(request).toBeEnabled()
  await expect(photos(guest)).toHaveCount(0)

  stage('approving and verifying the latest original photo')
  const original = await save(host, 'Save photo')
  expect(original.readUInt16BE()).toBe(0xffd8)
  await request.tap()
  await expect(button(host, 'Send original')).toBeVisible()
  await expect(photos(guest)).toHaveCount(0)
  await button(host, 'Send original').click()
  await expect(photos(guest)).toHaveCount(1, {timeout:15_000})
  expect((await save(guest, 'Save photo')).equals(original)).toBe(true)
  expect((await save(guest, 'Save JPEG')).equals(original)).toBe(true)

  stage('reviewing a camera-initiated share on the controller')
  const offer = button(host, 'Share this original').first()
  await offer.click()
  await expect(button(guest, 'Accept original')).toBeVisible()
  await button(guest, 'Decline transfer').tap()
  await expect(photos(guest)).toHaveCount(1)
  await offer.click()
  await button(guest, 'Accept original').tap()
  await expect(photos(guest)).toHaveCount(2, {timeout:15_000})
  expect((await save(guest, 'Save JPEG')).equals(original)).toBe(true)
  await button(guest, 'Remove photo').first().tap()
  await expect(photos(guest)).toHaveCount(1)
  await expect(guest.getByRole('link', {name:'Save JPEG'})).toBeHidden()

  stage('synchronized drawing and clearing')
  await button(guest, 'Draw').tap()
  const ink = guest.locator('canvas.rc-ink')
  await ink.scrollIntoViewIfNeeded()
  const box = (await ink.boundingBox())!
  await guest.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4)
  await guest.mouse.down()
  await guest.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, {steps:12})
  await guest.mouse.up()
  const marks = host.locator('.rc-ink[data-marks]')
  await expect(marks).toHaveAttribute('data-marks', /^[1-9]\d*$/)
  await button(guest, 'Clear drawings').tap()
  await expect(marks).toHaveAttribute('data-marks', '0')
  await button(guest, 'Done drawing').tap()

  stage('analyzing a frame locally without contacting AI')
  let networkRequests = 0
  const observe = (req: Request) => {
    if (/^https?:/.test(req.url())) networkRequests++
  }
  guest.on('request', observe)
  await button(guest, 'Director').tap()
  await button(guest, 'Analyze frame').tap()
  await expect(guest.getByText(/brightness/i).first()).toBeVisible()
  await expect(button(guest, 'Ask AI director')).toBeVisible()
  guest.off('request', observe)
  expect(networkRequests).toBe(0)
  expect(await walletRoles(guest)).toEqual([])
  expect(await state(guest)).toMatchObject({requests:0, overflow:0})

  stage('loading the AI Connect panel')
  const started = Date.now()
  await button(guest, 'Ask AI director').tap()
  // The production browser fetches the lazy SDK over the network with the
  // service worker disabled. Time this separately from the wallet response.
  await expect(guest.getByRole('dialog', {name:'Ask AI', exact:true})).toBeVisible({timeout:relay ? 20_000 : 5_000})
  if (relay) console.log('AI Connect panel ready in', Date.now() - started, 'ms')
  stage('reviewing the scripted director question')
  const log = guest.getByRole('log')
  await expect(log).toContainText(/brightness/i)
  stage('checking the retrieved remote guide')
  await expect(log.locator('a[href="#guide/remote"]')).toBeVisible()
  await expect(log.getByRole('alert')).toHaveCount(0)
  expect(await walletRoles(guest)).toEqual(['user', 'tool'])
  stage('returning from AI Connect to the live camera')
  await button(guest, 'Back to camera').tap()
  await expect(guest.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => previewColor(guest)).toBe('red')
  expect(await state(host)).toMatchObject({requests:1, live:1, sending:true, zoom:2})

  stage('ending the session during an active countdown')
  await startTimer(host, guest)
  await button(guest, 'End session').tap()
  for (const page of [host, guest]) {
    await expect(ended(page)).toBeVisible()
    await expect(page.getByTestId('countdown')).toBeHidden()
  }
  await host.waitForTimeout(3_200)
  await expect(photos(host)).toHaveCount(3)
}

for (const scenario of ['decline', 'qr', 'link', 'tools', 'silent', 'fullscreen'] as const) {
  const fullscreen = scenario === 'fullscreen'
  if (relay && (scenario === 'silent' || fullscreen)) continue
  const byLink = scenario === 'link'
  const approve = scenario !== 'decline'
  const hasAlbum = approve && scenario !== 'silent'
  const title = fullscreen ? 'Full screen controller fallback, Escape, zoom, torch, exposure, capture and disconnect'
    : scenario === 'silent' ? 'Silent controller loss during a remote timer prevents capture and closes the camera within 12 seconds'
    : scenario === 'tools' ? 'Timer, reviewed burst command, consented original transfer, shared drawing and local director'
    : byLink ? 'Invite by link, switch apps before approval, then open camera, use live controls and disconnect'
    : approve ? 'QR handshake, live mobile preview, zoom, lens switch, photo, video and teardown'
    : 'declining a controller never sends any camera track'
  test((relay ? 'production TURN · ' : '') + title, async ({page:host, browser, baseURL}) => {
    test.setTimeout(relay ? 150_000 : 60_000)
    if (process.env.DEBUG || process.env.PWDEBUG) throw new Error('Disable browser debug logging for the pairing check.')
    // Avoid Playwright attaching the pairing code in an error-context file.
    process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1'
    let stage = 'initialization'
    const context = await browser.newContext({...devices['Pixel 5'], serviceWorkers:'block'})
    try {
      const guest = await context.newPage()
      const hostSignals = await isolate(host, baseURL!, true)
      const guestSignals = await isolate(guest, baseURL!)
      if (scenario === 'tools') await installDirectorWallet(guest)
      stage = byLink ? 'private link generation and copy' : 'camera startup and QR generation'
      const inject = (!relay || process.env.FOCAL_TEST_RECOVERY === '1') && (byLink || scenario === 'qr')
      if (inject) await interruptInvitation(host,byLink)
      await host.goto('/remote')
      if (fullscreen) await installLensLab(host)
      await button(host, byLink ? 'Invite by link' : 'Start camera').click()
      const invite = byLink ? checkedInvite(await copy(host, 'Copy link')) : await scan(host)
      if (inject) {
        stage = 'verifying invitation recovery'
        await verifyRecovery(host,byLink)
      }
      if (byLink) {
        stage = 'sending the invitation with the camera off'
        await brieflyBackground(host)
        expect(await state(host)).toMatchObject({requests:0, live:0, sending:false})
      }
      stage = 'joining the camera'
      await guest.goto(invite.href)
      await expect(button(guest, 'Connect to camera')).toBeVisible()
      expect(guestSignals.length).toBe(0)
      let reads = 0
      if (byLink && !relay) {
        await guest.route('**/api/remote', route => {
          if (route.request().postDataJSON().op === 'join' && ++reads === 1)
            return route.fulfill({status:503, json:{ok:false}})
          return route.fallback()
        })
      }
      await button(guest, 'Connect to camera').tap()
      stage = 'waiting for the controller code'
      const shown = guest.getByTestId('pair-code')
      await expect(shown).toHaveText(/^(?:\d\s*){6}$/, {timeout:relay ? 45_000 : 15_000})
      if (byLink && !relay) expect(reads).toBe(2)
      if (relay) {
        stage = 'relay selection'
        for (const signals of [hostSignals, guestSignals]) {
          expect(signals.some(raw => JSON.parse(raw).op === 'ice')).toBe(true)
        }
        for (const page of [host, guest]) await expect.poll(() => relayCount(page)).toBeGreaterThan(0)
        console.log('Selected relay transports per endpoint', await relayCount(host), await relayCount(guest))
      }
      stage = 'exchanging the controller code'
      const digits = (await shown.innerText()).replace(/\s/g, '')
      const code = byLink ? await copy(guest, 'Copy code') : digits
      if (byLink) {
        expect(code === digits).toBe(true)
        await Promise.all([brieflyBackground(guest), brieflyBackground(host)])
      }
      stage = 'approval checks'
      const input = host.getByLabel('Controller code', {exact:true})
      await input.fill(code === '000000' ? '111111' : '000000')
      await expect(button(host, 'Allow control')).toBeDisabled()
      for (const page of [host,guest]) await expect(page.getByTestId('connection-path')).toHaveCount(0)
      expect(await state(host)).toMatchObject({audio:false, requests:byLink ? 0 : 1, live:byLink ? 0 : 1, sending:false})
      expect(await state(guest)).toMatchObject({requests:0, live:0})
      const key = invite.hash.split('/').at(-1)!
      for (const signal of [...hostSignals, ...guestSignals]) {
        expect(signal.includes(key)).toBe(false)
        expect(/a=candidate:|a=fingerprint:|a=ice-pwd:|m=video /.test(signal)).toBe(false)
      }
      const summary = guest.locator('.rc-connection summary')
      if (!approve) {
        stage = 'declining control'
        await button(host, 'Decline').click()
      } else {
        if (fullscreen) {
          await expect(host.locator('.rc-approve')).toContainText(/torch/i)
          expect((await lensSettings(host)).torch).toBe(false)
        }
        await input.fill(code)
        await expect(button(host, 'Allow control')).toBeEnabled()
        if (byLink) expect(await state(host)).toMatchObject({requests:0, live:0, sending:false})
        stage = 'opening the approved live preview'
        await button(host, 'Allow control').click()
        stage = 'decoding the first approved video frames'
        if (fullscreen) await expect.poll(() => previewTime(guest), {timeout:10_000}).toBeGreaterThan(0)
        else await expect.poll(() => previewColor(guest), {timeout:10_000}).toBe('red')
        stage = 'checking the approved camera track'
        expect(await state(host)).toMatchObject({requests:1, audio:false, live:1, sending:true})
        if (relay) {
          stage = 'verifying TURN selection with video active'
          for (const page of [host, guest]) await expect.poll(() => relayCount(page)).toBeGreaterThan(0)
        }
        stage = 'preview encoding limits'
        expect((await state(host)).previewLimited).toBe(true)
        stage = 'live connection details'
        for (const page of [host,guest]) {
          await expect(page.getByTestId('connection-path')).toHaveText(relay?'Relay':'Direct')
        }
        await summary.tap()
        await expect(guest.getByText(/round-trip time/i)).toBeVisible()
        expect((await state(guest)).overflow).toBe(0)
        await summary.tap()
        expect(await state(guest)).toMatchObject({requests:0, overflow:0})
      }
      if (scenario === 'silent') {
        await loseController(host, guest, name => {stage = name})
      } else if (scenario === 'tools') {
        await exerciseTools(host, guest, name => {stage = name})
      } else if (fullscreen) {
        await expandController(host, guest, name => {stage = name})
      } else if (approve) {
        await button(guest, 'Composition grid').tap()
        const grid = await guest.locator('.rc-grid').boundingBox()
        expect(grid!.width / grid!.height).toBeCloseTo(4/3, 1)
        stage = 'zoom and camera switching'
        const zoom = guest.getByRole('slider', {name:/zoom/i})
        await zoom.press('ArrowRight')
        await expect.poll(async () => (await state(host)).zoom).toBeGreaterThan(1)
        await button(guest, 'Flip camera').tap()
        await expect.poll(() => previewColor(guest), {timeout:10_000}).toBe('green')
        expect(await state(host)).toMatchObject({requests:2, audio:false, lens:'user', live:1})
        stage = 'preview encoding limits after lens switch'
        expect((await state(host)).previewLimited).toBe(true)
        if (byLink && !relay) {
          stage = 'missing browser statistics'
          await guest.evaluate(() => {
            const {peers} = (window as Window & {fixtureDevice?:Device}).fixtureDevice!
            for (const peer of peers) peer.getStats=async()=>{throw new Error('Unavailable')}
          })
          await expect(guest.getByTestId('connection-path')).toHaveText('Unknown',{timeout:7000})
          await expect(summary).toContainText('Unavailable')
        }
      }
      if (fullscreen || scenario === 'qr' || byLink) {
        const surface = fullscreen ? guest.locator('.rc-expanded') : guest
        const control = (name:string) => surface.getByRole('button', {name, exact:true})
        stage = 'still capture'
        await control('Take photo').tap()
        const photo = await save(host, 'Save photo')
        expect(photo.readUInt16BE()).toBe(0xffd8)
        stage = 'video capture'
        await control('Start recording').tap()
        await expect(control('Stop recording')).toBeVisible()
        if (fullscreen) {
          const start = await previewTime(guest)
          await expect.poll(() => previewTime(guest)).toBeGreaterThan(start + 1)
        } else {
          const first = (await state(host)).frames
          await expect.poll(async () => (await state(host)).frames).toBeGreaterThan(first + 15)
        }
        await control('Stop recording').tap()
        const clip = await save(host, 'Save video')
        const webm = clip.readUInt32BE() === 0x1a45dfa3
        const mp4 = clip.toString('ascii', 4, 8) === 'ftyp'
        expect(webm || mp4).toBe(true)
        stage = 'ending the session from the controller'
        await control('End session').tap()
        if (fullscreen) {
          await expect(guest.locator('.rc-expanded')).toHaveCount(0)
          await expect(guest.locator('html.rc-immersive')).toHaveCount(0)
          await expect(ended(host)).toBeVisible()
          expect((await lensSettings(host)).torch).toBe(false)
          await expect(host.getByRole('link', {name:'Save video', exact:true})).toBeVisible()
        }
      }
      stage = 'teardown and album'
      if (hasAlbum) {
        await expect(ended(host)).toBeVisible()
        await host.getByRole('link',{name:'Help Center',exact:true}).last().click()
        await button(host,'Stay and save').click()
        await expect(photos(host)).toHaveCount(scenario === 'tools' ? 3 : 1)
        await expect(host).toHaveURL(/#remote$/)
      }
      for (const page of [host, guest]) {
        await expect(ended(page)).toBeVisible({timeout:10_000})
        await expect(page.getByTestId('connection-path')).toHaveCount(0)
        await expect.poll(() => state(page)).toMatchObject({live:0, open:0})
        expect((await page.pageErrors()).map(e => e.name)).toEqual([])
      }
      if (hasAlbum) {
        await host.getByRole('link',{name:'Help Center',exact:true}).last().click()
        await button(host,'Clear and leave').click()
        await expect(host.getByRole('combobox',{name:'Search help articles'})).toBeVisible()
      }
    } catch (error) {
      // Failures may include a full invitation URL or one-time
      // confirmation code in a Playwright call log. Report only the stage.
      const check = relay ? 'Production TURN verification' : 'Local pairing'
      const result = error instanceof Error && /timeout|timed out/i.test(error.message) ? ' timed out' : ' failed'
      throw new Error(check + result + ' during ' + stage + '.')
    } finally {
      await context.close()
    }
  })
}
