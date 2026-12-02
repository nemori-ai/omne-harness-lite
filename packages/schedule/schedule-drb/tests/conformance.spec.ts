import type { Asker, TenantId } from '@omne-harness/drb-contract'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { createScheduleKind } from '@omne-harness/schedule-drb'
import { describe, it } from 'vitest'
import { ID, JOB_EVENTS, viewOf } from './views.ts'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const view = viewOf('active')

async function subject(): Promise<KindSubject> {
  return {
    kind: createScheduleKind({
      events: JOB_EVENTS,
      view: async (asker, schedule) => ({
        kind: 'read',
        view: asker.principal === 'p1' && schedule === ID ? view : null,
      }),
    }),
    blind: createScheduleKind({
      events: JOB_EVENTS,
      view: async () => ({ kind: 'unavailable', reason: 'the schedule row is not there' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: { name: 'digest', purpose: 'the morning digest' },
    found: { kind: 'schedule', identity: ID },
    absent: { kind: 'schedule', identity: '00000000-0000-4000-8000-000000000009' },
    observable: { kind: 'schedule', identity: ID },
    partial: {},
  }
}

describe('schedule answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})
