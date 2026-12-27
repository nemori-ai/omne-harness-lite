import { expect, it } from 'vitest'

it('the root entry gives the page, the list of instances, the commits and the watch over files, without Cordis', async () => {
  const root = (await import('@omne-harness/workspace-ui')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'REGISTER_HINT',
    'StaleNotice',
    'WorkspacesPage',
    'commit',
    'createWorkspaceChoices',
    'recheck',
    'watchFiles',
  ])
})

it('the Cordis entry gives how the module is made, the page, the tab beside a session, the key of the list and the parts', async () => {
  const cordis = (await import('@omne-harness/workspace-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'CONVENTION_VIEW',
    'WORKSPACES_PAGE_ID',
    'WORKSPACES_PAGE_ORDER',
    'WORKSPACE_FILES_ID',
    'conventionView',
    'createWorkspaceUiModule',
    'workspaceChangedFilesKey',
    'workspaceChoicesKey',
    'workspaceCopiesHereKey',
    'workspaceFileOpenerKey',
    'workspaceParts',
  ])
  expect(cordis['workspaceChoicesKey']).toBe('workspace.choices')
})
