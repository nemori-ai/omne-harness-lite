import { defineConfig } from '@playwright/test'

// What each plugin a release carries in stock has to do, on the page the app draws, in a browser without a window.
// It starts no app: `pnpm run build` here and in the server, `pnpm run stock` there, and a Chrome are all it needs.
export default defineConfig({
  testDir: 'e2e/stock',
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  timeout: 240_000,
  reporter: [['list']],
  outputDir: 'test-results/stock',
  use: { trace: 'retain-on-failure' },
})
