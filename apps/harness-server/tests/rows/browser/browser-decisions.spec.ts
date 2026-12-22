import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import type { SessionScopeOwnership } from '../../../src/entry/session-scope-source.ts'
import { browserDecisionWork } from '../../../src/rows/browser/browser-decisions.ts'

const org = organizationCodec.parse(`org_${'0'.repeat(26)}`)
const a = accountCodec.parse(`acc_${'1'.repeat(26)}`)
const b = accountCodec.parse(`acc_${'2'.repeat(26)}`)
if (!org.ok || !a.ok || !b.ok) throw new Error('fixture tenant')
const A = tenant(org.value, a.value)
const B = tenant(org.value, b.value)
const SESSION = 'session-1' as SessionId
const WORK = Object.freeze({ work: 'the work principal of session-1' })

function sources(ownership: SessionScopeOwnership, issued: 'ok' | 'denied' | 'absent' = 'ok') {
  const asked: unknown[] = []
  const looked: unknown[] = []
  return {
    asked,
    looked,
    owners: () => ({
      lookup: async (scope: unknown) => {
        looked.push(scope)
        return ownership
      },
    }),
    sessionWork: () =>
      issued === 'absent'
        ? undefined
        : {
            forSession: async (input: unknown) => {
              asked.push(input)
              return issued === 'ok'
                ? { ok: WORK }
                : { failure: { kind: 'denied' as const, action: 'issue' } }
            },
          },
  }
}

describe('whose work a rerank in a browser scope is (release row)', () => {
  it('is the session that owns the scope now, acted for by the coordinator as that session’s work', async () => {
    const s = sources({ kind: 'bound', tenant: A, session: SESSION, generation: 'g1' })
    expect(await browserDecisionWork(A, s)('scope-1')).toEqual({
      tenant: A,
      session: SESSION,
      principal: WORK,
    })
    expect(s.looked).toEqual([{ ref: 'scope-1' }])
    expect(s.asked).toEqual([{ actor: 'coordinator', tenant: A, session: SESSION }])
  })

  it('is nobody’s for a scope of another tenant, an unbound or unknown scope, or when no principal is issued', async () => {
    const other = sources({ kind: 'bound', tenant: B, session: SESSION, generation: 'g1' })
    expect(await browserDecisionWork(A, other)('scope-1')).toBeUndefined()
    expect(other.asked).toEqual([])
    for (const kind of ['unbound', 'unknown', 'unavailable'] as const)
      expect(await browserDecisionWork(A, sources({ kind }))('scope-1')).toBeUndefined()
    const bound = { kind: 'bound', tenant: A, session: SESSION, generation: 'g1' } as const
    expect(await browserDecisionWork(A, sources(bound, 'denied'))('scope-1')).toBeUndefined()
    expect(await browserDecisionWork(A, sources(bound, 'absent'))('scope-1')).toBeUndefined()
    const noOwners = { owners: () => undefined, sessionWork: sources(bound).sessionWork }
    expect(await browserDecisionWork(A, noOwners)('scope-1')).toBeUndefined()
  })
})
