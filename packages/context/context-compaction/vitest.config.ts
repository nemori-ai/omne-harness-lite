import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { testTiers } from '../../../vitest.tiers.mts'

export default defineConfig(({ mode }) => {
  const tiers = testTiers(mode)
  return {
    resolve: {
      alias: [
        {
          find: /^@omne-harness\/context-compaction$/,
          replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
        },
        {
          find: /^@omne-harness\/context-compaction\/cordis$/,
          replacement: fileURLToPath(new URL('./src/cordis.ts', import.meta.url)),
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
