import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/plugin-access')

it("the root entry exports the contribution and the reports in memory; how a protocol a plugin writes is made is the access layer's", () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'combineSources',
    'createPluginContribution',
    'createPluginReports',
  ])
})
