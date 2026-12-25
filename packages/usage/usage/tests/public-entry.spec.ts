import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/usage')

it('exports the query service and the registry, nothing of Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['createUsage', 'createUsageSources'])
})
