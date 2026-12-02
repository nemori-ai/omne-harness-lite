import type { Asker, TenantId } from '@omne-harness/drb-contract'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { createMcpEndpointKind, type EndpointFacts } from '@omne-harness/mcp-drb'
import { describe, it } from 'vitest'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const facts = (events: EndpointFacts['events']): EndpointFacts => ({
  tool: 'mcp__mail',
  source: events.length === 0 ? null : 'mcp.mail-abc',
  usable: { ok: true },
  programmable: true,
  actions: [
    {
      name: 'send_reply',
      summary: 'Replies in a thread.',
      parameters: ['thread', 'text'],
      schema: { type: 'object', properties: { thread: { type: 'string' } } },
    },
  ],
  events,
  watching: { state: 'watching' },
})
const MAIL = facts([
  { name: 'Reply Received', type: 'reply-received-x1a2b3c4d', attributes: ['thread'] },
])

async function subject(): Promise<KindSubject> {
  return {
    kind: createMcpEndpointKind({
      look: async (asker, endpoint) => {
        if (asker.principal !== 'p1') return { kind: 'not-found' }
        if (endpoint === 'mail') return { kind: 'found', facts: MAIL }
        return endpoint === 'quiet' ? { kind: 'found', facts: facts([]) } : { kind: 'not-found' }
      },
    }),
    blind: createMcpEndpointKind({
      look: async () => ({ kind: 'unavailable', reason: 'MCP cannot be read now' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: { name: 'thread', purpose: 'the mail thread with Zhang San' },
    found: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
    absent: { kind: 'mcp.endpoint', identity: 'gone' },
    observable: { kind: 'mcp.endpoint', identity: 'mail', scope: { thread: 't-42' } },
    partial: {},
  }
}

describe('mcp.endpoint answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
