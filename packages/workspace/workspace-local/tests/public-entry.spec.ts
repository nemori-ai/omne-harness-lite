import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-local')

it('the public entry exports the SQL repository, its materials, the minting and the application', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CONVENTIONS_TOLD',
    'DEFAULT_BEFORE_STEP_MS',
    'DEFAULT_CHANGE_KEEP_MS',
    'DEFAULT_MENTION_SEARCH_MS',
    'beforeStepMsIn',
    'changeKeepMsOf',
    'conventionsAreTold',
    'conventionsTold',
    'copyTermsIn',
    'createDomainBinding',
    'createMinting',
    'createSqlWorkspaceStore',
    'createWorkspaceLocalApplication',
    'mentionSearchMsOf',
    'outsideFilesIn',
    'rulesAwayTold',
    'workspaceBeforeStepSettings',
    'workspaceChangeKeepingSettings',
    'workspaceCopiesSettings',
    'workspaceMentionSearchSettings',
    'workspaceOutsideFilesItems',
    'workspaceOutsideFilesSettings',
    'workspacePersistenceParticipant',
    'workspaceSqlMaterials',
    'workspaceStorageDomain',
    'workspaceTellingConventionsSettings',
  ])
})
