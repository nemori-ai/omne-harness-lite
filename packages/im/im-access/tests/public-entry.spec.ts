import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/im-access')
const cordisEntry = await import('@omne-harness/im-access/cordis')

it('the root entry exports the contribution, and the Cordis entry the plugin that mounts it', () => {
  expect(Object.keys(rootEntry as Record<string, unknown>)).toEqual([
    'createImContribution',
    'IM_CHANGES',
  ])
  expect(Object.keys(cordisEntry as Record<string, unknown>)).toEqual(['createImAccessPlugin'])
})
