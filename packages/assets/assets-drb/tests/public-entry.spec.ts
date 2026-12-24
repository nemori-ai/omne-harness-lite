import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/assets-drb')

it('exports the constructor of the asset kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['ASSET_KIND', 'createAssetKind'])
})
