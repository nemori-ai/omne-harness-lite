import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/long-run-access')
const cordisEntry = await import('@omne-harness/long-run-access/cordis')

it('the root entry exports the contribution, and the Cordis entry the plugin that mounts it', () => {
  expect(Object.keys(rootEntry as Record<string, unknown>)).toEqual(['createLongRunContribution'])
  expect(Object.keys(cordisEntry as Record<string, unknown>)).toEqual(['createLongRunAccessPlugin'])
})
