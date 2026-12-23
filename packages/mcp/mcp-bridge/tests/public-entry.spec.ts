import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-bridge')

it('the public entry gives the conversion, the outcome mapping and the entry source', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'MAX_FORM_FIELDS',
    'MCP_ENDPOINT_GATE',
    'MCP_INVOKE_GATE',
    'MCP_SOURCE_PREFIX',
    'MCP_TASK_WAIT_OWNER',
    'PEER_MARK',
    'PEER_TEXT_BEGIN',
    'PEER_TEXT_END',
    'commandOf',
    'commandText',
    'createMcpEntrySource',
    'createMcpSkillSource',
    'createTaskWaitBridge',
    'endpointTool',
    'failureText',
    'mcpActionExecutor',
    'mcpSkillName',
    'mcpTaskWait',
    'settle',
    'unavailableText',
  ])
})
