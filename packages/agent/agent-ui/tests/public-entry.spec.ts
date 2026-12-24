import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/agent-ui')
const cordisEntry = await import('@omne-harness/agent-ui/cordis')

it('the root entry exports the driver and the drawing, and the Cordis entry the module, its key and its parts', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['LoopDriver', 'SessionLoop'])
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'agentDefinitionChoicesKey',
    'agentParts',
    'createAgentUiModule',
    'sessionLoopViewKey',
  ])
})
