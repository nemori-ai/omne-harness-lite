import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-asset-source')

it('the public entry exports the layer source, its bodies and readers, the layouts and the digests', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'assetDigests',
    'layoutsOf',
    'workspaceAssetRef',
    'workspaceBody',
    'workspaceLayerSource',
    'workspaceMemberOf',
    'workspaceReader',
  ])
})
