import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dispatch')
const testingEntry = await import('@omne-harness/dispatch/testing')

it('exports the registry, the scripts, the identities and the helpers of the ports on the root', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'acceptDispatch',
    'applyEvent',
    'ask',
    'confirmStop',
    'createDispatching',
    'dispatchIdOf',
    'dropCopies',
    'isUnfinished',
    'messageInputOf',
    'recordDelivery',
    'recordNotice',
    'reportInputOf',
  ])
})

it('exports the fakes, the memory store and the conformance cases on the testing entry', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'FAKE_GATE',
    'FAKE_LOOP_BASIS',
    'FAKE_MODEL_BASIS',
    'acceptedDispatch',
    'attachedRoot',
    'createMemoryDispatchStore',
    'fakeAuthority',
    'fakeClock',
    'fakeCopies',
    'fakeDefinitions',
    'fakeIsolation',
    'fakeModels',
    'fakePermissions',
    'fakeSessions',
    'fakeWaits',
    'lackingRoot',
    'matches',
    'memoryTxn',
    'sessionNamed',
    'storeConformanceCases',
    'tenantOf',
  ])
})
