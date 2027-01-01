// After npm run build, use node e2e/mobile-pair.mjs for a local two-engine check.
// FOCAL_TURN_TEST=1 deliberately uses two live rooms and four relay credentials.
// FOCAL_SWAP_INVITES=1 pairs the iPhone camera by link and the Pixel camera by QR.
// Both engines use virtual cameras. No invitations are logged and no AI requests are made.
import {chromium, webkit, devices, expect} from '@playwright/test'
import {readFile, mkdir} from 'node:fs/promises'
import {preview} from 'vite'
import jsQR from 'jsqr'
import {installCamera} from './virtual-camera.mjs'
import {exerciseViewfinder} from './viewfinder.mjs'
import {installDirectorWallet, walletRoles} from './director-wallet.ts'
import {interruptInvitation, verifyRecovery} from './invitation-fault.ts'
import {strict as assert} from 'node:assert'

const relay = process.env.FOCAL_TURN_TEST === '1'
const candidate = process.env.FOCAL_LOCAL_BUILD === '1'
const cameraEnds = process.env.FOCAL_CAMERA_ENDS === '1'
const swapInvites = process.env.FOCAL_SWAP_INVITES === '1'
const recover = process.env.FOCAL_TEST_RECOVERY === '1'
const director = process.env.FOCAL_TEST_DIRECTOR === '1'
if(candidate && !relay) throw Error('Local build override only applies to TURN checks.')
const origin = relay ? 'https://focal-help.vercel.app' : 'http://127.0.0.1:4195'
const dir = process.env.FOCAL_MOBILE_REPORT
if (process.env.DEBUG || process.env.PWDEBUG || process.env.NODE_DEBUG) throw Error('Turn off debugging for private pairing tests.')
const image = 'data:image/jpeg;base64,' + (await readFile('public/focal.jpg')).toString('base64')
const button = (p,name) => p.getByRole('button',{name,exact:true})
const tap = (p,name) => button(p,name).tap()
const files = (p,type='photo') => p.getByRole('link',{name:'Save '+type,exact:true})
const poll = (fn,timeout=10000) => expect.poll(fn,{timeout,intervals:[120,250,400]})

// Never retain request bodies, URLs, WebRTC descriptions or browser error text.
function observeSignals(page,role) {
  const allowed = new Set(['ice','create','join','answer','poll','end'])
  const requests = new WeakMap()
  const entries = []
  page.on('request',req=>{
    if(req.method()!=='POST' || req.url()!==origin+'/api/remote') return
    let op
    try { op=req.postDataJSON()?.op } catch { return }
    if(!allowed.has(op)) return
    const entry={op,start:performance.now(),status:'pending'}
    requests.set(req,entry)
    entries.push(entry)
  })
  page.on('response',res=>{
    const entry=requests.get(res.request())
    if(entry) entry.status=res.status()
  })
  function finish(req,failed) {
    const entry=requests.get(req)
    if(!entry) return
    entry.duration=Math.round(performance.now()-entry.start)
    if(failed) entry.status='transport failure'
  }
  page.on('requestfinished',req=>finish(req,false))
  page.on('requestfailed',req=>finish(req,true))
  return failed=>{
    const counts={}
    for(const {op,status,start,duration} of entries) {
      counts[op]=(counts[op]??0)+1
      if(failed || status!==200) {
        console.log(role,'signal',op,'status',status,'ms',duration??Math.round(performance.now()-start))
      }
    }
    console.log(role,'signal counts',counts)
  }
}

function probe(relay) {
  const device = window.lab = {requests:0, tracks:[], peers:[], copied:'',audio:false,states:[],candidates:[],ends:0}
  const send=RTCDataChannel.prototype.send
  RTCDataChannel.prototype.send=function(data){
    if(this.label==='focal-remote-v1' && typeof data==='string' && JSON.parse(data).kind==='end') device.ends++
    return send.call(this,data)
  }
  const get = navigator.mediaDevices.getUserMedia
  navigator.mediaDevices.getUserMedia = async options => {
    device.requests++
    device.audio ||= !!options.audio
    const stream = await get(options)
    device.tracks.push(...stream.getTracks())
    return stream
  }
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{device.copied=text}}})
  const policy = cfg => relay ? {...cfg,iceTransportPolicy:'relay'} : {...cfg,iceServers:[]}
  window.RTCPeerConnection = class extends RTCPeerConnection {
    constructor(cfg) {
      super(policy(cfg))
      device.peers.push(this)
      this.addEventListener('iceconnectionstatechange',()=>device.states.push(this.iceConnectionState))
      this.addEventListener('icecandidate',e=>{if(e.candidate)device.candidates.push(e.candidate.type)})
    }
    setConfiguration(cfg) {super.setConfiguration(policy(cfg))}
  }
}

async function phone(name,camera) {
  const ios = name==='iPhone 13'
  const browser = ios ? await webkit.launch() : await chromium.launch({
    channel:'chrome',args:['--use-fake-device-for-media-stream'],
  })
  try {
    const page = await browser.newPage({...devices[name],serviceWorkers:'block',locale:'en-US',acceptDownloads:true})
    // In a temporary, fake-device-only context Chrome needs local candidate
    // discovery to communicate with WebKit on loopback without STUN or TURN.
    if(!ios && !relay)await page.context().grantPermissions(['camera'],{origin})
    page.setDefaultTimeout(12000)
    page.on('pageerror',err=>{
      console.log(name,err.message.includes('RTCDataChannel')?'data channel error':'page error')
    })
    // Expected network noise from deliberately blocked analytics is not a UI error.
    const runtimeErrors=[]
    page.on('console',entry=>{
      if(['warning','error'].includes(entry.type()) &&
        /React error|Encountered two children|Uncaught |Each child in a list|Maximum update depth|ResizeObserver loop/i.test(entry.text()))
        runtimeErrors.push(entry.type())
    })
    const reportSignals=observeSignals(page,camera?'camera':'controller')
    await page.route('**/*',route=>{
      const req=route.request(), url=new URL(req.url())
      if (url.protocol==='blob:' || url.protocol==='data:') return route.continue()
      // Test the local release against the real pairing API without changing
      // public assets or sending account traffic from the isolated browser.
      if (candidate && url.origin===origin && req.method()==='GET') {
        if (url.pathname==='/remote') return route.fulfill({path:'dist/index.html'})
        if (/^\/(?:assets\/[\w.-]+\.(?:css|js|woff2)|focal\.jpg|aperture\.svg)$/.test(url.pathname))
          return route.fulfill({path:'dist'+url.pathname})
        return route.abort('blockedbyclient')
      }
      const ok = url.origin===origin && (req.method()==='GET' || (req.method()==='POST' && url.pathname==='/api/remote'))
      return ok ? route.continue() : route.abort('blockedbyclient')
    })
    await page.routeWebSocket('**/*', socket=>socket.close())
    // Install both in one init script, before any application code runs.
    await page.addInitScript('('+installCamera.toString()+')('+JSON.stringify(camera?image:'')+',"'+(camera?'camera':'controller')+'");('+probe.toString()+')('+relay+')')
    console.log(name,ios?'WebKit':'Chrome',browser.version(),camera?'camera':'controller',page.viewportSize())
    return {browser,page,reportSignals,runtimeErrors}
  } catch(e) {await browser.close();throw e}
}

async function state(p) {
  return p.evaluate(async()=>{
    const {peers,tracks,requests,audio}=window.lab
    const pc = peers.at(-1)
    const track=tracks.find(t=>t.readyState==='live')
    const v=document.querySelector('.rc-screen video')
    const connected=pc?.connectionState==='connected'
    let relayed=false
    if(connected) {
      const report=await pc.getStats()
      const used=[...report.values()].filter(t=>t.type==='transport' && t.selectedCandidatePairId)
      relayed=used.length>0 && used.every(t=>{
        const pair=report.get(t.selectedCandidatePairId)
        return pair?.state==='succeeded' && report.get(pair.localCandidateId)?.candidateType==='relay'
      })
    }
    return {requests,audio,states:window.lab.states,candidates:window.lab.candidates,ends:window.lab.ends,live:tracks.filter(t=>t.readyState==='live').length,
      lens:track?.getSettings().facingMode,zoom:track?.getSettings().zoom,
      sending:!!pc?.getSenders().some(s=>s.track?.readyState==='live'),
      marks:document.querySelector('.rc-ink')?.getAttribute('data-marks'),
      open:peers.some(c=>c.signalingState!=='closed'),connection:pc?.connectionState, ice:pc?.iceConnectionState,relayed,
      overflow:document.documentElement.scrollWidth-innerWidth,visible:!document.hidden,
      video:v?.videoWidth||0, silent: !v?.srcObject?.getAudioTracks().length,playing:!!v?.videoWidth&&!v.paused,
      ended:!!document.querySelector('.rc-screen[hidden]'),alert:!!document.querySelector('[role=alert]')}
  })
}

async function frame(p) {
  return p.evaluate(()=>{
    const video=document.querySelector('.rc-screen video')
    if(!video?.videoWidth || video.readyState<2 || video.paused)return null
    const canvas=document.createElement('canvas')
    canvas.width=32;canvas.height=18
    const ctx=canvas.getContext('2d')
    ctx.drawImage(video,0,0,32,18)
    const pixels=ctx.getImageData(0,0,32,18).data
    const red=pixels.filter((_,i)=>i%4===0)
    if(Math.max(...red)-Math.min(...red)<50)return null
    return [...red]
  })
}
async function motion(p) {
  await poll(async()=>!!await frame(p),15000).toBe(true)
  const first=await frame(p)
  await poll(async()=>{
    const next=await frame(p)
    return next && next.filter((v,i)=>Math.abs(v-first[i])>=8).length>5
  }).toBe(true)
}

async function scan(qr) {
  const bits=await qr.evaluate(c=>c.toDataURL('image/png').length>100 && {
    width:c.width, pixels:Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data.filter((_,i)=>i%4===0))
  })
  const rgba = new Uint8ClampedArray(bits.pixels.length*4)
  bits.pixels.forEach((v,i)=>rgba.set([v,v,v,255],i*4))
  return jsQR(rgba,bits.width,bits.width)?.data
}

async function snapshot(p,name,fullPage=true) {
  if(!dir) return
  assert(await p.locator('.rc-live').count() && !await p.locator('.pair-code,.rc-code,.rc-approve').count())
  if(!fullPage) return p.screenshot({path:dir+'/'+name+'.png',scale:'css'})
  const y=await p.evaluate(()=>scrollY)
  await p.evaluate(()=>scrollTo(0,0))
  await p.screenshot({path:dir+'/'+name+'.png',scale:'css',fullPage:true})
  await p.evaluate(y=>scrollTo(0,y),y)
}

async function session(camera,controller,byLink) {
  let host,guest,stage='starting browsers'
  const step=name=>{stage=name;console.log('Checking',name)}
  try {
    host=await phone(camera,true)
    guest=await phone(controller,false)
    const h=host.page, g=guest.page
    if(recover) await interruptInvitation(h,byLink)
    if(director) await installDirectorWallet(g)
    step(byLink?'private invitation':'virtual camera and QR')
    await h.goto(origin+'/remote',{waitUntil:'domcontentloaded'})
    const entry = await h.locator('script[type="module"][src]').first().getAttribute('src')
    assert(/^\/assets\/[\w.-]+\.js$/.test(entry))
    console.log('Client bundle',entry)
    const started=performance.now()
    await tap(h,byLink?'Invite by link':'Start camera')
    const target=byLink?button(h,'Copy link'):h.getByRole('img',{name:'Pairing QR code'})
    const ended=h.getByRole('heading',{name:'Session ended',exact:true})
    await target.or(ended).first().waitFor({timeout:45000})
    if(await ended.isVisible()) {
      stage=byLink?'session ended before link':'session ended before QR'
      throw new Error()
    }
    console.log(byLink?'Link ready in':'QR ready in',Math.round(performance.now()-started),'ms')
    if(recover) await verifyRecovery(h,byLink)
    let invite
    if(byLink) {
      await target.tap()
      invite=await h.evaluate(()=>window.lab.copied)
    } else invite=await scan(target)
    assert(invite?.startsWith(origin+'/remote#join/'))
    step('pairing and pre-approval privacy')
    await g.goto(invite,{waitUntil:'domcontentloaded'})
    assert.equal(await g.locator('script[type="module"][src]').first().getAttribute('src'),entry)
    await tap(g,'Connect to camera')
    await g.getByTestId('pair-code').or(g.getByRole('heading',{name:'Session ended'})).first().waitFor({timeout:47000})
    const code=await g.getByTestId('pair-code').innerText({timeout:1000})
    assert(/^\d{6}$/.test(code))
    const input=h.getByLabel('Controller code',{exact:true})
    await input.fill(code==='000000'?'111111':'000000')
    await expect(button(h,'Allow control')).toBeDisabled()
    assert.equal((await state(h)).requests,byLink?0:1)
    assert.equal((await state(h)).sending,false)
    assert.equal((await state(g)).video,0)
    assert.equal((await state(g)).requests,0)
    await input.fill(code)
    await tap(h,'Allow control')
    step('live moving, silent video')
    await expect(button(g,'Take photo')).toBeVisible({timeout:16000})
    if(await button(g,'Play preview').isVisible())await tap(g,'Play preview')
    for(const p of [h,g]) {
      await motion(p)
      await expect(p.getByTestId('connection-path')).toHaveText(relay?'Relay':'Direct',{timeout:12000})
      if(relay) await poll(async()=>(await state(p)).relayed).toBe(true)
      expect(await state(p)).toMatchObject({overflow:0,audio:false,silent:true,playing:true})
    }
    await snapshot(g,controller+' preview')
    await exercise(h,g,controller,step)
    step('ending from the '+(cameraEnds?'camera':'controller')+' and releasing both peers')
    const [initiator,recipient]=cameraEnds?[h,g]:[g,h]
    await tap(initiator,'End session')
    for(const p of [h,g]) {
      await poll(async()=>await state(p)).toMatchObject({live:0,open:false,ended:true})
    }
    // WebKit can deliver channel errors after the remote end event.
    await h.waitForTimeout(500)
    for(const p of [h,g]) {
      assert.equal((await p.pageErrors()).length,0)
    }
    assert.equal((await state(initiator)).ends,1)
    assert.equal((await state(recipient)).ends,0)
    assert.equal((await state(g)).requests,0)
    for(const device of [host,guest]) {
      assert.equal(device.runtimeErrors.length,0,'Browser console reported a runtime issue')
      device.reportSignals(false)
    }
    console.log('Disconnect verified: 1 notification, 0 echoes, 0 open peers, 0 live tracks, 0 page errors')
    console.log('PASS',camera,'to',controller,relay?'TURN':'local')
  }catch(error){
    // Keep private URLs and transient codes out of all diagnostics.
    console.log('FAIL during',stage,error.name,'location',error.stack?.match(/(?:mobile-pair|viewfinder)\.mjs:\d+/)?.[0])
    for (const phone of [host,guest]) {
      phone?.reportSignals(true)
      if(phone)console.log(await state(phone.page).catch(()=>({closed:true})))
    }
    process.exitCode=1
  }finally{await guest?.browser.close();await host?.browser.close()}
}

async function download(page,type) {
  const [saved]=await Promise.all([page.waitForEvent('download'),files(page,type).first().tap()])
  const bytes=await readFile(await saved.path())
  assert(bytes.length>1024)
  return bytes
}

async function exercise(h,g,controller,step) {
  await exerciseViewfinder(h,g,controller,step,snapshot)
  step('cancelling a countdown from the camera')
  await tap(g,'Timer')
  await tap(g,'Start 3s timer')
  await expect(g.getByTestId('countdown')).toBeVisible()
  await tap(h,'Cancel timer')
  await expect(g.getByTestId('countdown')).toBeHidden()
  await h.waitForTimeout(3200)
  await expect(files(h)).toHaveCount(0)
  step('reviewing and running a timed three-photo burst')
  await tap(g,'Command')
  await g.getByLabel('Camera command',{exact:true}).fill('Zoom to 2x and take 3 photos in 3 seconds')
  await tap(g,'Review command')
  await expect(button(g,'Run command')).toBeVisible()
  assert.equal((await state(h)).zoom,1)
  await expect(files(h)).toHaveCount(0)
  await tap(g,'Run command')
  for(const p of [h,g]) await expect(p.getByTestId('countdown')).toBeVisible()
  await poll(async()=>(await state(h)).zoom).toBe(2)
  await expect(files(h)).toHaveCount(3,{timeout:15000})
  await expect(g.getByTestId('countdown')).toBeHidden()
  step('declining a transfer')
  await tap(g,'Request original')
  await tap(h,'Decline transfer')
  await expect(button(g,'Request original')).toBeEnabled()
  await expect(files(g)).toHaveCount(0)
  step('sending original JPEG and comparing downloads')
  await tap(g,'Request original')
  await tap(h,'Send original')
  await expect(files(g)).toHaveCount(1,{timeout:20000})
  const photo = await download(h,'photo'), copy = await download(g,'photo')
  assert.equal(photo.readUInt16BE(),0xffd8)
  assert(photo.equals(copy))
  console.log('Identical JPEG bytes',copy.length)
  await snapshot(g,controller+' received')
  step('switching lenses and checking the preview')
  await tap(g,'Flip camera')
  await poll(async()=>(await state(h)).lens).toBe('user')
  // The new virtual lens resets zoom to 1. Wait for the controller to
  // receive this state before it draws on the replacement canvas.
  await expect(g.getByRole('slider',{name:/zoom/i})).toHaveValue('1')
  await motion(g)
  step('drawing on both screens')
  await tap(g,'Draw')
  await tap(g,'Arrow')
  const ink = g.locator('canvas.rc-ink')
  await expect(button(g,'Arrow')).toHaveAttribute('aria-pressed','true')
  await expect(ink).toHaveAttribute('data-active','true')
  await ink.evaluate(c=>c.scrollIntoView({block:'center'}))
  // Use a locator for the start point so WebKit finishes scrolling and
  // verifies that the actual drawing surface receives the pointer.
  await ink.hover({position:await ink.evaluate(c=>({x:c.clientWidth*.18,y:c.clientHeight*.29}))})
  const box=await ink.boundingBox()
  await g.mouse.down()
  await g.mouse.move(box.x+box.width*.65,box.y+box.height*.43,{steps:12})
  await g.mouse.up()
  await expect(g.locator('.rc-ink')).toHaveAttribute('data-marks','1')
  await expect(h.locator('.rc-ink')).toHaveAttribute('data-marks','1')
  await snapshot(g,controller+' arrow')
  await tap(g,'Clear drawings')
  await expect(h.locator('.rc-ink')).toHaveAttribute('data-marks','0')
  await tap(g,'Done drawing')
  step('local Director analysis')
  const requests = []
  const observe=req=>{if (req.url().startsWith('http')) requests.push(req.resourceType())}
  g.on('request',observe)
  await tap(g,'Director')
  await tap(g,'Analyze frame')
  await expect(g.locator('.rc-metrics')).toContainText('Brightness')
  await expect(button(g,'Ask AI director')).toBeVisible()
  await g.locator('.rc-reading summary').tap()
  const prompt=await g.locator('.rc-reading details p').innerText()
  assert(prompt.includes('brightness')&&!/data:|blob:|#join\/|\d{6}/.test(prompt))
  assert.equal(requests.length,0)
  g.off('request',observe)
  await g.locator('.rc-reading summary').tap()
  await snapshot(g,controller+' director')
  if(director) {
    step('AI Connect with scripted wallet and read-only tool result')
    assert.deepEqual(await walletRoles(g),[])
    await tap(g,'Ask AI director')
    await expect(g.getByRole('dialog',{name:'Ask AI',exact:true})).toBeVisible({timeout:20000})
    const log=g.getByRole('log')
    await expect(log).toContainText(/brightness/i)
    await expect(log.locator('a[href="#guide/remote"]')).toBeVisible({timeout:10000})
    await expect(log.getByRole('alert')).toHaveCount(0)
    assert.deepEqual(await walletRoles(g),['user','tool'])
    await tap(g,'Back to camera')
    await expect(g.getByRole('dialog')).toHaveCount(0)
    await motion(g)
    console.log('Verified SDK, prompt privacy, guide citation and live preview on return')
  }
  if(await button(g,'Close tool').isVisible()) await tap(g,'Close tool')
  step('recording in full screen, checking the clock and playing back a silent clip')
  await tap(g,'Enter full screen')
  const badge=g.locator('.rc-expanded .rc-badge')
  await tap(g,'Start recording')
  await expect(button(g,'Stop recording')).toBeVisible()
  const size=g.viewportSize()
  await g.setViewportSize({width:320,height:568})
  await expect(badge).toContainText(/Recording\s*0:0[2-9]/)
  await expect(g.locator('.rc-expanded .rc-take')).toBeDisabled()
  await expect(g.locator('.rc-expanded .rc-leave-live')).toBeInViewport({ratio:1})
  await snapshot(g,controller+' viewfinder recording',false)
  await tap(g,'Stop recording')
  await expect(badge).not.toContainText('Recording')
  await g.setViewportSize(size)
  await tap(g,'Exit full screen')
  await expect(g.locator('.rc-expanded')).toHaveCount(0)
  await expect(files(h,'video')).toHaveCount(1,{timeout:15000})
  const movie=await download(h,'video')
  const format=movie.readUInt32BE()===0x1a45dfa3?'WebM':movie.toString('ascii',4,8)==='ftyp'?'MP4':null
  assert(format)
  console.log('Clip',format,movie.length,'bytes')
  const clip=h.getByLabel('Recorded clip',{exact:true})
  await clip.scrollIntoViewIfNeeded()
  await clip.evaluate(v=>v.play())
  await poll(async()=>clip.evaluate(v=>v.currentTime)).toBeGreaterThan(.1)
  step('remote single photo')
  await tap(g,'Take photo')
  await expect(files(h)).toHaveCount(4)
  for(const p of [h,g])assert.equal((await state(p)).overflow,0)
}

if(dir) await mkdir(dir,{recursive:true})
console.log(candidate?'Local client with production TURN':relay?'Published client with production TURN':'Local client with direct connection')
const server=relay?null:await preview({preview:{port:4195,host:'127.0.0.1',strictPort:true}})
try {
  await session('iPhone 13','Pixel 5',swapInvites)
  await session('Pixel 5','iPhone 13',!swapInvites)
}finally{await server?.close()}
