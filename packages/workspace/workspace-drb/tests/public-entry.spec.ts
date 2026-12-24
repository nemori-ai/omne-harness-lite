import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-drb')

it('exports the constructor of the workspace kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['WORKSPACE_KIND', 'createWorkspaceKind'])
})
