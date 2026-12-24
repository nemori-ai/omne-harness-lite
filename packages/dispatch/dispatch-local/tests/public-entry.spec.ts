import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dispatch-local')
const cordisEntry = await import('@omne-harness/dispatch-local/cordis')

it('exports the SQL materials, the store, the application and the policy on the root', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DispatchPolicyError',
    'createDispatchLocalApplication',
    'createSqlDispatchStore',
    'dispatchPersistenceParticipant',
    'dispatchPolicySchema',
    'dispatchSqlMaterials',
  ])
})

it('exports the provider plugin on the cordis entry, and nothing else', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createDispatchLocalPlugin'])
})
