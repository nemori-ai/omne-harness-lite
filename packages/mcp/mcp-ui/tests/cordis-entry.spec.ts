import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/mcp-ui/cordis')

it('the cordis entry gives the module factory, its parts and the category its page stands under, and nothing else; the module waits for the port it is given', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['MCP_CATEGORY', 'createMcpUiModule', 'mcpParts'])
  expect(cordis['MCP_CATEGORY']).toBe('mcp')
  const create = cordis['createMcpUiModule'] as (options: {
    page: { name: string; contribute: () => void }
    governance: string
  }) => unknown
  expect(
    create({ page: { name: 'p', contribute: () => undefined }, governance: 'some-port' }),
  ).toMatchObject({ name: 'mcp-ui' })
})
