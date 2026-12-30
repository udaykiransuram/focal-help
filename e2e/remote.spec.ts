import {expect, test, type Page} from '@playwright/test'

test.use({serviceWorkers:'block'})

// Camera permission and link validation have to work even without a camera.
async function denyCamera(page: Page, baseURL: string) {
  let signals = 0
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/remote') signals++
    return url.origin === baseURL ? route.continue() : route.abort('blockedbyclient')
  })
  await page.addInitScript(() => {
    const attempts: boolean[] = []
    Object.assign(window, {cameraAttempts:attempts})
    Object.defineProperty(navigator, 'mediaDevices', {configurable:true, value:{
      async getUserMedia({audio}: MediaStreamConstraints) {
        attempts.push(!!audio)
        throw new DOMException('Test denial', 'NotAllowedError')
      },
    }})
  })
  return async () => ({
    signals,
    audioRequests: await page.evaluate(() => (window as Window & {cameraAttempts?:boolean[]}).cameraAttempts),
  })
}

test('a malformed camera link never starts the camera or submits a pairing request', async ({page, baseURL}) => {
  const attempts = await denyCamera(page, baseURL!)
  await page.goto('/remote#join/invalid/short')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('button', {name:'Connect to camera'})).toHaveCount(0)
  expect(await attempts()).toEqual({signals:0, audioRequests:[]})
})

test('opening the remote needs no permission and a denied request creates no room', async ({page, baseURL}) => {
  const attempts = await denyCamera(page, baseURL!)
  await page.goto('/')
  await page.getByRole('link', {name:'Camera remote', exact:true}).click()
  const start = page.getByRole('button', {name:'Start camera', exact:true})
  await expect(start).toBeVisible()
  expect(await attempts()).toEqual({signals:0, audioRequests:[]})
  await start.click()
  await expect(page.getByRole('alert')).toContainText(/camera access/i)
  await expect(page.getByRole('img', {name:'Pairing QR code'})).toHaveCount(0)
  expect(await attempts()).toEqual({signals:0, audioRequests:[false]})
})

test('the guides remain usable when the remote module is unavailable', async ({page}) => {
  await page.route('**/assets/Remote-*.js', route=>route.abort())
  await page.goto('/#remote')
  await expect(page.getByRole('alert')).toContainText('needs a connection')
  await page.getByRole('link',{name:'Return to help center'}).click()
  await expect(page.getByRole('combobox',{name:'Search help articles'})).toBeVisible()
})

test('a slow private invitation can be cancelled before opening the camera', async ({page,baseURL}) => {
  const attempts = await denyCamera(page,baseURL!)
  const pending = Promise.withResolvers<void>()
  const operations:string[] = []
  await page.route('**/api/remote', async route => {
    operations.push(route.request().postDataJSON().op)
    await pending.promise
    await route.abort().catch(()=>{})
  })
  try {
    await page.goto('/remote')
    await page.clock.install()
    await page.getByRole('button',{name:'Invite by link',exact:true}).click()
    await expect.poll(()=>operations).toEqual(['ice'])
    await page.clock.fastForward(8_500)
    await expect(page.getByText(/still connecting/i)).toBeVisible()
    await page.getByRole('button',{name:'End session',exact:true}).click()
    pending.resolve()
    await expect(page.getByRole('heading',{name:'Session ended'})).toBeVisible()
    await page.clock.fastForward(45_000)
    expect((await attempts()).audioRequests).toEqual([])
    expect(operations).toEqual(['ice'])
  } finally {
    pending.resolve()
  }
})

test('both pairing actions fit the initial OnePlus viewport without starting a camera', async ({page, baseURL}) => {
  const attempts = await denyCamera(page, baseURL!)
  await page.setViewportSize({width:363,height:679})
  await page.goto('/remote')
  await expect(page.getByRole('button', {name:'Invite by link',exact:true})).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for(const name of ['Start camera','Invite by link']) {
    const rect = await page.getByRole('button',{name,exact:true}).boundingBox()
    expect(rect!.y + rect!.height).toBeLessThanOrEqual(679)
  }
  expect(await attempts()).toEqual({signals:0, audioRequests:[]})
})
