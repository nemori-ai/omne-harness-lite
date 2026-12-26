import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace')
const testingEntry = await import('@omne-harness/workspace/testing')

it('the public entry exports the service factories, the type registry and the scripts', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'adoptSources',
    'associateInstance',
    'changeRelation',
    'createCatalog',
    'createFileChanges',
    'createFileNews',
    'createFileWrites',
    'createFiles',
    'createGovernance',
    'createInstances',
    'createManagementTypes',
    'createNameIndex',
    'createSources',
    'destroyWorkspace',
    'dissociateInstance',
    'forgetting',
    'noteUnrecorded',
    'once',
    'recordChange',
    'registerWorkspace',
    'typeLookup',
  ])
})

it('the testing entry exports the memory store, the fakes and the conformance cases', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'createMemoryStore',
    'emptyFacts',
    'fakeAccess',
    'fakeAuthority',
    'fakeMinting',
    'fakeTenant',
    'fakeWorkspaceId',
    'fakeWorld',
    'memoryTxn',
    'storeConformanceCases',
    'typeConformanceCases',
  ])
})
