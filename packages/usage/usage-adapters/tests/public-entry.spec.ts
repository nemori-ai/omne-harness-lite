import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/usage-adapters')

it('exports the pure mappings, the two sources and the session scope, nothing of Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'modelUsageFact',
    'modelUsageSource',
    'msBetween',
    'msOfDuration',
    'sessionUsageScope',
    'toolUsageFact',
    'toolUsageSource',
  ])
})
