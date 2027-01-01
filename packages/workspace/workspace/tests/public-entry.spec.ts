import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace')
const testingEntry = await import('@omne-harness/workspace/testing')

it('the public entry exports the service factories, the type registry and the scripts', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'COPY_SCRIPTS',
    'adoptSources',
    'associateInstance',
    'changeRelation',
    'createCatalog',
    'createConventions',
    'createCopies',
    'createFileChanges',
    'createFileNews',
    'createFileWrites',
    'createFiles',
    'createGovernance',
    'createInstances',
    'createLandings',
    'createManagementTypes',
    'createNameIndex',
    'createSources',
    'createUpkeep',
    'destroyWorkspace',
    'dissociateInstance',
    'forgetting',
    'landingDueMs',
    'noteUnrecorded',
    'once',
    'readDeclared',
    'recordChange',
    'registerWorkspace',
    'rootOf',
    'setRulesReach',
    'typeLookup',
    'withCopyNews',
  ])
})

it('the testing entry exports the memory store, the fakes and the conformance cases', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'copyConformanceCases',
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
