import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-access')

it('the public entry exports the contribution of the workspace protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createWorkspaceContribution'])
})
