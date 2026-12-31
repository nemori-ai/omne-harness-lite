import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/workspace-local/cordis')

it('the cordis entry exports the plugin that binds the workspace services', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createWorkspaceLocalPlugin'])
})
