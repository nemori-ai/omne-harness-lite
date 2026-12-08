import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { testTiers } from '../../../vitest.tiers.mts'

export default defineConfig(({ mode }) => {
  const tiers = testTiers(mode)
  return {
    resolve: {
      alias: [
        {
          find: /^@omne-harness\/request-context-contract(\/testing)?$/,
          replacement: fileURLToPath(new URL('./src$1/index.ts', import.meta.url)),
        },
      ],
    },
    test: {
      ...tiers,
      include: ['tests/**/*.spec.ts'],
      typecheck: {
        ...tiers.typecheck,
        enabled: true,
        include: ['tests/**/*.spec-d.ts'],
        tsconfig: './tsconfig.test.json',
      },
    },
  }
})
