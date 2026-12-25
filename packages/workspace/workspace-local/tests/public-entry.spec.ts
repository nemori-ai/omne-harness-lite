import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-local')

it('the public entry exports the SQL repository, its materials, the minting and the application', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_CHANGE_KEEP_MS',
    'changeKeepMsOf',
    'createDomainBinding',
    'createMinting',
    'createSqlWorkspaceStore',
    'createWorkspaceLocalApplication',
    'outsideFilesIn',
    'workspaceChangeKeepingSettings',
    'workspaceOutsideFilesItems',
    'workspaceOutsideFilesSettings',
    'workspacePersistenceParticipant',
    'workspaceSqlMaterials',
    'workspaceStorageDomain',
  ])
})
