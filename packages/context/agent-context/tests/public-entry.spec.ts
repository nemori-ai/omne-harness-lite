import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/agent-context')
const cordisEntry = await import('@omne-harness/agent-context/cordis')

it('the root entry exports the factories, the absent sources and the tools source, and no Cordis value', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFINITION_SECTION_PREFIX',
    'absentDefinitions',
    'absentToolLookup',
    'createAgentRequests',
    'createContextMaterials',
    'definitionContributions',
    'definitionPrompt',
    'definitionSourceOf',
    'toolsSourceOf',
  ])
})

it('the Cordis entry exports the plugin class, the measured plugin factory and the X-3 key name', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'AgentContextProvider',
    'MODEL_PREPARATION_RESOURCES',
    'createAgentContextPlugin',
  ])
})
