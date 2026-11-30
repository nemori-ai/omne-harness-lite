import { expect, it } from 'vitest'

it('exports the constructor of the asset kind and its key', async () => {
  const root = (await import('@omne-harness/assets-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['ASSET_KIND', 'createAssetKind'])
})
