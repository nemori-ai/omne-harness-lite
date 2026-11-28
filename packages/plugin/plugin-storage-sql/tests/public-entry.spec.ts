import { expect, it } from 'vitest'

it('the public entry is the materials, the participant name and the SQL plugin data', async () => {
  const root = (await import('@omne-harness/plugin-storage-sql')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createSqlPluginData',
    'pluginSqlMaterials',
    'pluginStoreParticipant',
  ])
})
