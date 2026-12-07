import { createAgentKind } from '@omne-harness/dispatch-drb'
import type { Asker, TenantId } from '@omne-harness/drb-contract'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { describe, it } from 'vitest'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const EVENTS = ['delivered', 'failed']

async function subject(): Promise<KindSubject> {
  return {
    kind: createAgentKind({
      events: EVENTS,
      typeOf: async (asker, name) => ({
        kind: 'read',
        type: asker.principal === 'p1' && name === 'designer' ? 'master' : null,
      }),
    }),
    blind: createAgentKind({
      events: EVENTS,
      typeOf: async () => ({ kind: 'unavailable', reason: 'the catalog is not there' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: { name: 'designer', purpose: 'the poster designer' },
    found: { kind: 'dispatch.agent', identity: 'designer' },
    absent: { kind: 'dispatch.agent', identity: 'nobody' },
    observable: { kind: 'dispatch.agent', identity: 'designer' },
    partial: { show: ['truncated'] },
  }
}

describe('dispatch.agent answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
