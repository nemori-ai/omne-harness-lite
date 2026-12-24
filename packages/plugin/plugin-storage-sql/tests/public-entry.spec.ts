import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/plugin-storage-sql')

it('the public entry is the materials, the participant name and the SQL plugin data', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createSqlPluginData',
    'pluginSqlMaterials',
    'pluginStoreParticipant',
  ])
})
