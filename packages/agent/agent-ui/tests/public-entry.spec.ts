import { expect, it } from 'vitest'

it('the root entry exports the driver and the drawing, and the Cordis entry the module, its key and its parts', async () => {
  const root = (await import('@omne-harness/agent-ui')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['LoopDriver', 'SessionLoop'])
  const cordis = (await import('@omne-harness/agent-ui/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'agentDefinitionChoicesKey',
    'agentParts',
    'createAgentUiModule',
    'sessionLoopViewKey',
  ])
})
