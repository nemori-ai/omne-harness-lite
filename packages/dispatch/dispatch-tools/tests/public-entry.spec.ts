import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dispatch-tools')

it('exports the tool module, its executors, the port of a call and the protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DISPATCH_CLOSED_RESULT',
    'LIST_RELATIONS',
    'WORKFLOW_DEFINITION_RULES',
    'WORKFLOW_NODE_CATALOG',
    'agentsAdoption',
    'agentsCommandNames',
    'agentsContract',
    'agentsExecutor',
    'agentsOf',
    'agentsParameterCodec',
    'agentsSummaries',
    'agentsToolModule',
    'answerAgents',
    'attachAgents',
    'bindAgents',
    'createAgentsAuthor',
    'createWorkflowAuthor',
    'dispatchExecutor',
    'runExecutor',
    'targetOf',
    'workflowCommandNames',
    'workflowGraphDefects',
    'workflowToolModule',
  ])
})
