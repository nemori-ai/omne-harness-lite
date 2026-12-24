import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/drb-local')

it('the root entry exports the SQL materials, the store, the application and the default identities', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createDrbLocalApplication',
    'createSqlDrbStore',
    'drbPersistenceParticipant',
    'drbSqlMaterials',
    'mintDrbId',
  ])
})
