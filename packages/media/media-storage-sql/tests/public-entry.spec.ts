import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-storage-sql')

it('the public entry exports the index, its materials and the name of its participant', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createSqlMediaIndex',
    'mediaIndexParticipant',
    'mediaSqlMaterials',
  ])
})
