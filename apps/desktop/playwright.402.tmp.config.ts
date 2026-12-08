import { defineConfig } from '@playwright/test'
import type { Target } from './e2e/desktop.ts'

export default defineConfig<{ target: Target }>({
  testDir: 'e2e',
  testMatch: 'live-call.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 300_000,
  reporter: [['list']],
  outputDir: '../../tmp/live-line/logs/402/e2e-out',
  use: { trace: 'off', video: 'off' },
  projects: [{ name: 'unpackaged', use: { target: 'unpackaged' } }],
})
