import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4181'
const channel = process.env.PLAYWRIGHT_USE_CHROME === '1' ? 'chrome' : undefined

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL,
    actionTimeout: 8_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {name: 'desktop', use: {...devices['Desktop Chrome'], channel}},
    // The two-peer suite creates its own isolated mobile controller.
    {name: 'iphone', testIgnore: /pairing\.spec\.ts$/, use: {...devices['iPhone 13'], browserName: 'webkit'}},
    {name: 'pixel', testIgnore: /pairing\.spec\.ts$/, use: {...devices['Pixel 5'], browserName: 'chromium', channel}},
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4181 --strictPort',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
