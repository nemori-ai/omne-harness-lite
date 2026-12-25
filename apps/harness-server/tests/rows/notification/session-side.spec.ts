import { describe, expect, it } from 'vitest'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import type { SessionId, SessionLineId, WorkSnapshot } from '@omne-harness/session-contract'
import { keptAsOf, referencesOf } from '../../../src/rows/notification/session-side.ts'
import type { NamedWork } from '../../../src/rows/session-provider/work-port.ts'

const tenant = tenantIdSchema.parse('tenant/o/a')
const line = 'a' as SessionLineId
const segments = ['a' as SessionId]
const work: NamedWork = {
  lineOf: async (_tenant, session) =>
    session === 'elsewhere'
      ? { kind: 'none' }
      : session === 'unread'
        ? { kind: 'unavailable' }
        : { kind: 'line', line },
  standing: async (_tenant, session) => {
    if (session === 'elsewhere') return { kind: 'none' }
    if (session === 'unread') return { kind: 'unavailable' }
    return session === 'waiting'
      ? { kind: 'on-the-way', line, segments, from: 'waiting' as SessionId, next: 'c' as SessionId }
      : {
          kind: 'work',
          line,
          segments,
          session: 'c' as SessionId,
          stands: 'quiet',
          work: {} as WorkSnapshot,
        }
  },
}

describe('the references of an agent, by the line of work of its session', () => {
  const references = referencesOf(work)

  it('is kept under the line; a session the tenant has none of is left as it is; an unread one is not told', async () => {
    const kept = ['b', 'elsewhere', 'unread'].map(each => references.kept(tenant, each))
    expect(await Promise.all(kept)).toEqual(['a', 'elsewhere', undefined])
    expect(await keptAsOf(work)('tenant/o/a', 'b')).toBe('a')
  })

  it('goes on in the last session of the line that is there', async () => {
    const current = ['b', 'waiting', 'elsewhere', 'unread'].map(each =>
      references.current(tenant, each),
    )
    expect(await Promise.all(current)).toEqual(['c', 'waiting', 'elsewhere', 'unread'])
  })

  it('leads a locator of a session to where its work goes on, and no other locator', async () => {
    const session = { kind: 'session', ref: 'b' } as const
    const job = { kind: 'job', ref: 'b' } as const
    expect(await references.leads(tenant, session)).toEqual({ kind: 'session', ref: 'c' })
    expect(await references.leads(tenant, job)).toEqual(job)
  })
})
