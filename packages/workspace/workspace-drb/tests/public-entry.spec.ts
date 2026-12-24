import { expect, it } from 'vitest'

it('exports the constructor of the workspace kind, its key and the reader of what a member names', async () => {
  const root = (await import('@omne-harness/workspace-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'WORKSPACE_KIND',
    'createWorkspaceKind',
    'workspaceMemberTarget',
  ])
})
