import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-drb')

it('exports the constructor of the MCP endpoint kind, its key and its scope rules', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'MCP_ENDPOINT_KIND',
    'bindScope',
    'createMcpEndpointKind',
    'scopeOf',
  ])
})
