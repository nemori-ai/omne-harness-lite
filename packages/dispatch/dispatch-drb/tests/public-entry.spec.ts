import { expect, it } from 'vitest'

it('exports the constructor of the agent definition kind and its key', async () => {
  const root = (await import('@omne-harness/dispatch-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['DISPATCH_AGENT_KIND', 'createAgentKind'])
})
