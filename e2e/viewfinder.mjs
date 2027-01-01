import {expect} from '@playwright/test'

const panel = page => page.locator('.rc-screen.rc-expanded')
const button = (page,name) => panel(page).getByRole('button',{name,exact:true})
const tap = (page,name) => button(page,name).tap()
const poll = fn => expect.poll(fn,{timeout:10000,intervals:[80,150,300]})
const settings = camera => camera.evaluate(() =>
  window.lab.tracks.find(track => track.readyState==='live')?.getSettings())

async function layout(page) {
  await expect(page).toHaveTitle(/Focal Help Center/)
  await expect(page.locator('vite-error-overlay')).toHaveCount(0)
  await expect(panel(page)).toBeVisible()
  await poll(() => panel(page).evaluate(el => {
    const r=el.getBoundingClientRect()
    return Math.abs(r.left)<2 && Math.abs(r.top)<2 && Math.abs(r.width-innerWidth)<2 &&
      Math.abs(r.height-innerHeight)<2 && el.scrollWidth<=el.clientWidth+1 &&
      document.documentElement.scrollWidth<=innerWidth+1
  })).toBe(true)
  // Check hit targets before Playwright can automatically scroll them into view.
  for(const name of ['Exit full screen','End session','Composition grid','Torch','Exposure','Timer','Draw',
    'Flip camera','Take photo','Start recording','Zoom to 2×']) {
    const control=button(page,name)
    await expect(control).toBeEnabled()
    await poll(() => control.evaluate(el => {
      const r=el.getBoundingClientRect()
      return r.left>=-1 && r.right<=innerWidth+1 && r.top>=-1 && r.bottom<=innerHeight+1 &&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
    })).toBe(true)
  }
}

async function enter(page) {
  await page.getByRole('button',{name:'Enter full screen',exact:true}).tap()
  await layout(page)
}

async function leave(page) {
  await tap(page,'Exit full screen')
  await expect(panel(page)).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Enter full screen',exact:true})).toBeVisible()
  await poll(() => page.evaluate(() => {
    const v=document.querySelector('.rc-screen video')
    return !document.fullscreenElement && !document.webkitFullscreenElement &&
      !!v?.videoWidth && !v.paused && v.readyState>=2
  })).toBe(true)
}

// Simulate two simultaneous touch pointers. Playwright's touchscreen.tap()
// only handles one contact. Keep both contacts inside the actual video.
async function pinch(page) {
  await panel(page).locator('.rc-gestures').evaluate(el => {
    const r=el.getBoundingClientRect()
    const send=(type,id,offset)=>el.dispatchEvent(new PointerEvent(type,{
      pointerId:id,pointerType:'touch',isPrimary:id===41,bubbles:true,cancelable:true,
      clientX:r.left+r.width/2+offset,clientY:r.top+r.height/2,
      button:0,buttons:type==='pointerup'?0:1,
    }))
    send('pointerdown',41,-30)
    send('pointerdown',42,30)
    send('pointermove',41,-60)
    send('pointermove',42,60)
    send('pointerup',41,-60)
    send('pointerup',42,60)
  })
}

export async function exerciseViewfinder(h,g,controller,step,snapshot) {
  step('camera full-window fallback without native fullscreen')
  const screen=h.locator('.rc-screen')
  await screen.evaluate(el => Object.defineProperty(el,'requestFullscreen',{configurable:true,value:undefined}))
  try {
    await enter(h)
    expect(await h.evaluate(() => !!document.fullscreenElement)).toBe(false)
  } finally {
    await screen.evaluate(el => delete el.requestFullscreen)
  }
  step('controller full screen in portrait')
  await enter(g)
  await snapshot(g,controller+' viewfinder portrait',false)
  await tap(g,'Composition grid')
  await expect(panel(g).locator('.rc-grid')).toBeVisible()
  await tap(g,'Composition grid')
  await expect(panel(g).locator('.rc-grid')).toHaveCount(0)

  step('filling the display without changing the camera zoom')
  await tap(g,'Fill preview')
  await expect(button(g,'Show full frame')).toBeVisible()
  await poll(()=>panel(g).locator('video').evaluate(v=>{
    const b=v.getBoundingClientRect(),scale=Math.min(b.width/v.videoWidth,b.height/v.videoHeight)
    return v.videoWidth*scale>=innerWidth-1 && v.videoHeight*scale>=innerHeight-1
  })).toBe(true)
  await snapshot(g,controller+' viewfinder fill',false)
  const screenSize=g.viewportSize()
  await g.touchscreen.tap(screenSize.width/2,screenSize.height/2)
  await poll(()=>settings(h)).toMatchObject({pointsOfInterest:[{x:expect.closeTo(.5,1),y:expect.closeTo(.5,1)}],zoom:1})
  await tap(g,'Show full frame')
  await layout(g)

  step('torch synchronization in both directions')
  await tap(g,'Torch')
  await poll(() => settings(h)).toMatchObject({torch:true})
  await expect(button(h,'Torch')).toHaveAttribute('aria-pressed','true')
  await tap(h,'Torch')
  await poll(() => settings(h)).toMatchObject({torch:false})
  await expect(button(g,'Torch')).toHaveAttribute('aria-pressed','false')

  step('controller tap focus on a letterboxed frame')
  const point=await panel(g).locator('video').evaluate(v=>{
    const r=v.getBoundingClientRect()
    const scale=Math.min(r.width/v.videoWidth,r.height/v.videoHeight)
    return {x:r.left+r.width/2-.13*v.videoWidth*scale,y:r.top+r.height/2+.07*v.videoHeight*scale}
  })
  await g.touchscreen.tap(point.x,point.y)
  const focus=()=>settings(h).then(s=>s?.pointsOfInterest?.[0])
  await poll(focus).toMatchObject({x:expect.closeTo(.37,1),y:expect.closeTo(.57,1)})
  const focused=await focus()
  step('remote zoom preset and two-pointer pinch without refocusing')
  await tap(g,'Zoom to 2×')
  await poll(() => settings(h)).toMatchObject({zoom:2})
  // The thumb moves optimistically. Wait for the camera's acknowledged value
  // on the other endpoint before using it as a pinch baseline.
  await expect(button(g,'Zoom to 2×')).toHaveAttribute('aria-pressed','true')
  await expect(panel(g).getByRole('slider',{name:'Zoom',exact:true})).toHaveValue('2')
  await pinch(g)
  await poll(() => settings(h)).toMatchObject({zoom:3})
  expect(await focus()).toEqual(focused)

  step('exposure compensation and reset without changing zoom')
  await tap(g,'Exposure')
  const ev=panel(g).getByRole('slider',{name:'Exposure compensation',exact:true})
  await ev.fill('1')
  await poll(() => settings(h)).toMatchObject({exposureCompensation:1,zoom:3})
  await tap(g,'Reset exposure')
  await poll(() => settings(h)).toMatchObject({exposureCompensation:0,zoom:3})
  if(await ev.isVisible())await tap(g,'Exposure')

  step('controller landscape layout and safe lens switching')
  const portrait=g.viewportSize()
  await tap(g,'Zoom to 1×')
  await poll(() => settings(h)).toMatchObject({zoom:1})
  await g.setViewportSize({width:portrait.height,height:portrait.width})
  await layout(g)
  await snapshot(g,controller+' viewfinder landscape',false)
  if(process.env.FOCAL_MOBILE_REPORT) {
    for(const [width,height] of [[320,568],[568,320],[768,1024],[1280,800]]) {
      step('viewfinder touch targets at '+width+' × '+height)
      await g.setViewportSize({width,height})
      await layout(g)
      await snapshot(g,controller+' viewfinder '+width,false)
    }
    await g.setViewportSize({width:portrait.height,height:portrait.width})
  }
  await tap(g,'Flip camera')
  await poll(() => settings(h)).toMatchObject({facingMode:'user'})
  for(const page of [h,g]) for(const name of ['Torch','Exposure']) {
    await poll(() => button(page,name).and(page.locator(':enabled')).count()).toBe(0)
  }
  await tap(g,'Flip camera')
  await poll(() => settings(h)).toMatchObject({facingMode:'environment',zoom:1,torch:false,exposureCompensation:0})
  await g.setViewportSize(portrait)
  await layout(g)
  step('full-screen timer and remote cancellation')
  await tap(g,'Timer')
  await tap(g,'Start 3s timer')
  await tap(h,'Cancel timer')
  await expect(panel(g).getByTestId('countdown')).toBeHidden()
  step('drawing and clearing a circle on the full-screen preview')
  await tap(g,'Draw')
  await tap(g,'Circle')
  const ink=panel(g).locator('canvas.rc-ink')
  await expect(ink).toHaveAttribute('data-active','true')
  const box=await ink.boundingBox()
  await g.mouse.move(box.x+box.width*.35,box.y+box.height*.41)
  await g.mouse.down()
  await g.mouse.move(box.x+box.width*.61,box.y+box.height*.56,{steps:8})
  await g.mouse.up()
  await expect(panel(h).locator('.rc-ink')).toHaveAttribute('data-marks','1')
  await tap(g,'Clear drawings')
  await expect(panel(h).locator('.rc-ink')).toHaveAttribute('data-marks','0')
  await tap(g,'Done drawing')
  step('leaving full screen without disconnecting or taking a photo')
  for(const page of [g,h]) {
    await leave(page)
    await expect(page.getByRole('link',{name:'Save photo',exact:true})).toHaveCount(0)
  }
}
