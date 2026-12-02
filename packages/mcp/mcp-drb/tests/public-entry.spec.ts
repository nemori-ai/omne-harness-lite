import { expect, it } from 'vitest'

it('exports the constructor of the MCP endpoint kind, its key and its scope rules', async () => {
  const root = (await import('@omne-harness/mcp-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'MCP_ENDPOINT_KIND',
    'bindScope',
    'createMcpEndpointKind',
    'scopeOf',
  ])
})
