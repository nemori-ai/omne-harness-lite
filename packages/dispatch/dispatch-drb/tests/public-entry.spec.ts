import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/dispatch-drb')

it('exports the constructor of the agent definition kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DISPATCH_AGENT_KIND', 'createAgentKind'])
})
