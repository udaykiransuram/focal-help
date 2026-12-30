// One real pairing, no retries. Two isolated pages, no physical permissions,
// system clipboard, recordings, trace files or failure screenshots.
import {readPairLink} from '../src/remote/pairlink.ts'

const origin = 'https://focal-help.vercel.app'
const entry = origin + '/remote'
const stages = new Set(['Invitation','Pairing','Approval','Live preview','TURN selection','Remote shutter','Disconnect'])
const button = (page, name) => page.getByRole('button', {name, exact:true})
const requireCheck = ok => { if (!ok) throw new Error() }

// Runs in each document before the app. Only the camera page can ever get
// a synthetic track. Bound frame generation independently of runner timeouts.
function installFixture(camera) {
  const probe = window.probe = {requests:0}
  Object.defineProperty(navigator, 'clipboard', {value:{
    writeText: async text => { probe.invite = text },
  }})
  Object.defineProperty(navigator, 'mediaDevices', {value:{
    enumerateDevices: async () => [],
    async getUserMedia(options) {
      if (++probe.requests !== 1 || !camera || options.audio || !options.video) throw new Error()
      const canvas = document.createElement('canvas')
      canvas.width = 160
      canvas.height = 90
      const ctx = canvas.getContext('2d')
      const stream = canvas.captureStream(5)
      probe.track = stream.getVideoTracks()[0]
      let x = 0
      const paint = () => {
        if (probe.track.readyState === 'ended') return
        ctx.fillStyle = '#215589'
        ctx.fillRect(0, 0, 160, 90)
        ctx.fillStyle = 'white'
        ctx.fillRect(x++ * 7 % 160, 0, 15, 90)
        setTimeout(paint, 200)
      }
      paint()
      setTimeout(() => probe.track.stop(), 25_000)
      return stream
    },
  }})
  const relay = config => ({...config, iceTransportPolicy:'relay'})
  window.RTCPeerConnection = class extends window.RTCPeerConnection {
    constructor(config) {
      super(relay(config))
      if (probe.peer) throw new Error()
      probe.peer = this
    }
    setConfiguration(config) { super.setConfiguration(relay(config)) }
  }
}

async function endpoint(browser, camera) {
  const page = await browser.newPage({serviceWorkers:'block', acceptDownloads:false, locale:'en-US'})
  page.setDefaultTimeout(10_000)
  await page.routeWebSocket('**/*', socket => socket.close())
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    const allowed = request.method() === 'POST' ? url.pathname === '/api/remote'
      : request.method() === 'GET' && !url.pathname.startsWith('/_vercel/')
    return url.origin === origin && allowed ? route.continue() : route.abort('blockedbyclient')
  })
  await page.addInitScript(installFixture, camera)
  return page
}

// Inspect the selected local candidate at BOTH ends. Never pass ICE details
// out of a page, and never count an unused relay candidate as a working path.
export async function selectedRelay(peer = window.probe.peer) {
  const report = await peer.getStats()
  let selected = false
  for (const transport of report.values()) {
    if (transport.type !== 'transport' || !transport.selectedCandidatePairId) continue
    const pair = report.get(transport.selectedCandidatePairId)
    if (pair?.state !== 'succeeded' || report.get(pair.localCandidateId)?.candidateType !== 'relay') return false
    selected = true
  }
  return selected
}

async function journey(stage) {
  const {chromium} = await import('@playwright/test')
  const browser = await chromium.launch({channel:'chrome', timeout:15_000})
  try {
    const host = await endpoint(browser, true)
    const guest = await endpoint(browser, false)
    const pages = [host, guest]
    let warned = false
    for (const page of pages) page.on('response', response => {
      if (!warned && response.url() === origin + '/api/remote' && response.headers()['x-focal-relay-budget']==='low') {
        warned=true
        console.log('::warning title=Focal relay capacity::Relay issuance paused or at least 80% of a reservation budget used. Review provider usage.')
      }
    })
    stage('Invitation')
    await host.goto(entry, {waitUntil:'domcontentloaded'})
    await button(host, 'Invite by link').click()
    await button(host, 'Copy link').click({timeout:40_000})
    const invite = await host.evaluate(() => window.probe.invite)
    requireCheck(readPairLink(invite) && invite.startsWith(entry + '#join/'))

    stage('Pairing')
    await guest.goto(invite, {waitUntil:'domcontentloaded'})
    await button(guest, 'Connect to camera').click()
    const code = (await guest.getByTestId('pair-code').innerText({timeout:45_000})).trim()
    requireCheck(/^\d{6}$/.test(code))

    stage('Approval')
    const input = host.getByLabel('Controller code', {exact:true})
    const approve = button(host, 'Allow control')
    await input.fill(code === '000000' ? '111111' : '000000')
    requireCheck(await approve.isDisabled())
    await input.fill(code)
    for (const page of pages) {
      requireCheck(await page.evaluate(() => window.probe.requests === 0 &&
        window.probe.peer.getSenders().every(sender => !sender.track)))
    }
    await approve.click()

    stage('Live preview')
    await guest.waitForFunction(() => {
      const video = document.querySelector('video[aria-label="Live camera preview"]')
      if (!video?.videoWidth || !video.srcObject || video.srcObject.getAudioTracks().length) return false
      const frames = video.getVideoPlaybackQuality().totalVideoFrames
      window.probe.firstFrame ??= frames
      return !video.paused && frames >= window.probe.firstFrame + 3
    })
    requireCheck(await host.evaluate(() => window.probe.track.readyState === 'live'))
    stage('TURN selection')
    for (const page of pages) {
      requireCheck(await page.evaluate(selectedRelay))
      await page.getByTestId('connection-path').filter({hasText:/^Relay$/}).waitFor()
    }

    stage('Remote shutter')
    await button(guest, 'Take photo').click()
    await host.getByRole('link', {name:'Save photo', exact:true}).waitFor()
    await guest.getByText('Photo captured on the camera phone.', {exact:true}).waitFor()

    stage('Disconnect')
    await button(guest, 'End session').click()
    for (const page of pages) {
      await page.getByRole('heading', {name:'Session ended', exact:true}).waitFor()
      requireCheck(await page.evaluate(() => window.probe.peer.signalingState === 'closed'))
      requireCheck((await page.pageErrors()).length === 0)
    }
    requireCheck(await host.evaluate(() => window.probe.requests === 1 && window.probe.track.readyState === 'ended'))
    requireCheck(await guest.evaluate(() => window.probe.requests === 0))
  } finally {
    await browser.close()
  }
}

// Never emit exception text. Even a browser timeout may contain a complete
// private invitation URL, verification code, or provider response.
export async function monitorPairing(check = journey, log = console.log, env = process.env) {
  let stage = 'Browser'
  try {
    requireCheck(!env.DEBUG && !env.PWDEBUG && !env.NODE_DEBUG)
    await check(next => { stage = stages.has(next) ? next : 'Browser' })
    log('Focal passed owner approval, live video over TURN on both peers, remote shutter and disconnect.')
    return true
  } catch {
    log('::error title=Focal pairing monitor failed::' + stage + ' check failed. See docs/operations.md.')
    return false
  }
}

if (import.meta.main && !(await monitorPairing())) process.exitCode = 1
