import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-storage-sql')

it('the public entry exports the store, its materials and the name of its participant', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createSqlAuthorizationRecords',
    'createSqlCatalogStore',
    'createSqlContinuationRecords',
    'createSqlEventRecords',
    'createSqlHoldingRows',
    'createSqlTaskRecords',
    'mcpSqlMaterials',
    'mcpStoreParticipant',
  ])
})
