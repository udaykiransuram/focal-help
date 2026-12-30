import {expect, test} from '@playwright/test'
import {journey} from '../scripts/monitor.mjs'

test.use({serviceWorkers:'block'})

test('production probe checks the rendered flow and detects a broken reporting endpoint', async ({page, context, baseURL}) => {
  expect(baseURL).toBe('http://127.0.0.1:4181')
  let calls = 0
  await context.route('**/api/client-error', async route => {
    const req = route.request()
    expect(req.method()).toBe('POST')
    expect(req.postData()).toBeNull()
    expect(req.headers()['x-focal-error']).toBe('monitor')
    await route.fulfill({status: ++calls === 1 ? 204 : 503})
  })
  await journey(page, baseURL)
  await expect(journey(await context.newPage(), baseURL)).rejects.toThrow('Diagnostics')
  expect(calls).toBe(2)
})
