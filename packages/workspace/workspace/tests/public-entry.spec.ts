import { expect, it } from 'vitest'

it('the public entry exports the service factories, the type registry and the scripts', async () => {
  const root = (await import('@omne-harness/workspace')) as Record<string, unknown>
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
    'createSources',
    'destroyWorkspace',
    'dissociateInstance',
    'noteUnrecorded',
    'once',
    'recordChange',
    'registerWorkspace',
    'typeLookup',
  ])
})

it('the testing entry exports the memory store, the fakes and the conformance cases', async () => {
  const testing = (await import('@omne-harness/workspace/testing')) as Record<string, unknown>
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
