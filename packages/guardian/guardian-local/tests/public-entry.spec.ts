import { expect, it } from 'vitest'

it('the public entry exports the storage, the policy and the setting', async () => {
  const root = (await import('@omne-harness/guardian-local')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'GUARDIAN_MODELS',
    'GUARDIAN_MODEL_ITEM',
    'createSqlReviews',
    'guardianModelOf',
    'guardianPersistenceParticipant',
    'guardianPolicySchema',
    'guardianSettings',
    'guardianSqlMaterials',
  ])
})
