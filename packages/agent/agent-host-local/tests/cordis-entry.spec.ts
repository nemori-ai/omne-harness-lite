import { expect, it } from 'vitest'

it('exports the agent-host plugin with its static inject list', async () => {
  const cordis = (await import('@omne-harness/agent-host-local/cordis')) as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'agentCacheWarmthSettingsPlugin',
    'agentDefinitionCategory',
    'agentDefinitionCategoryPlugin',
    'agentHostPlugin',
    'createAgentHostLocalPlugin',
    'loopDefinitionCategoryPlugin',
  ])
  const plugin = cordis.agentHostPlugin as { name: string; inject: readonly string[] }
  expect(plugin.name).toBe('agent-host')
  expect(plugin.inject).toEqual([
    'agentAccessCheck',
    'agentJournal',
    'agentAdoptions',
    'agentConditions',
    'agentRequests',
    'agentCompaction',
    'agentCompactionInputs',
    'agentModelSelection',
    'agentMessageHandoff',
    'agentClock',
    'modelRuntime',
    'agentJournalEntries',
    'agentMaterials',
    'agentReceivedCommits',
    'agentModelReceptionTargets',
    'agentLoopJournal',
    'agentLoopSelection',
    'agentLoopDefinitions',
    'agentLoopGraphs',
    'agentRunCancels',
    'agentHostPrincipal',
  ])
})
