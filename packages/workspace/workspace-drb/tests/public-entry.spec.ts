import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-drb')

it('exports the constructor of the workspace kind, its key and the reader of what a member names', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'WORKSPACE_KIND',
    'createWorkspaceKind',
    'sourcesKept',
    'workspaceMemberTarget',
  ])
})
