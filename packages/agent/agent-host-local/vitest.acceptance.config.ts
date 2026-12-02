import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['acceptance/**/*.acceptance.ts'],
    testTimeout: 150_000,
    hookTimeout: 60_000,
  },
})
