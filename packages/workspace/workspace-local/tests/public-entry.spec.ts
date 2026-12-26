import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-local')

it('the public entry exports the SQL repository, its materials, the minting and the application', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_BEFORE_STEP_MS',
    'DEFAULT_CHANGE_KEEP_MS',
    'beforeStepMsIn',
    'changeKeepMsOf',
    'copyTermsIn',
    'createDomainBinding',
    'createMinting',
    'createSqlWorkspaceStore',
    'createWorkspaceLocalApplication',
    'outsideFilesIn',
    'workspaceBeforeStepSettings',
    'workspaceChangeKeepingSettings',
    'workspaceCopiesSettings',
    'workspaceOutsideFilesItems',
    'workspaceOutsideFilesSettings',
    'workspacePersistenceParticipant',
    'workspaceSqlMaterials',
    'workspaceStorageDomain',
  ])
})
