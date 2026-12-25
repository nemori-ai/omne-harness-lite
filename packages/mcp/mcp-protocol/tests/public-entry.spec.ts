import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp-protocol')

it('the root entry exports only the mcp/v1 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['mcpProtocol'])
})
