import { expect, it } from 'vitest'

it('the root entry exports the SQL materials, the store, the application and the default identities', async () => {
  const root = (await import('@omne-harness/drb-local')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createDrbLocalApplication',
    'createSqlDrbStore',
    'drbPersistenceParticipant',
    'drbSqlMaterials',
    'mintDrbId',
  ])
})
