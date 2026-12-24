import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-ui')

it('the public entry exports the MCP page only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['McpPage'])
})
