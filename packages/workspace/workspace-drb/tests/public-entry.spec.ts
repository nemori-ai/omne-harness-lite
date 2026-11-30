import { expect, it } from 'vitest'

it('exports the constructor of the workspace kind and its key', async () => {
  const root = (await import('@omne-harness/workspace-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['WORKSPACE_KIND', 'createWorkspaceKind'])
})
