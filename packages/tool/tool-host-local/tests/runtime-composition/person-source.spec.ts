import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { LocalToolControlSubject } from '../../src/control-subject-adapter.ts'
import {
  createRuntimeSourceAccess,
  type RuntimeSourceRecovery,
} from '../../src/runtime-composition.ts'
import { callId, operationId, request, tenantA } from '../coordinator-values.ts'

const CALL = callId('person-call')
const ACCOUNT = 'acc-1'
const kept = (component: string, owner: string, work = ACCOUNT) => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component },
  work: { owner, work },
  tenant: tenantA,
})
const personSubject = (work: string): LocalToolControlSubject => ({
  tenant: tenantA,
  kind: 'acting-for-tenant',
  actor: { component: 'personCalls' },
  work: { owner: 'harness.person-calls', work },
})

/** Recovery of one call whose source kept this principal, over the recovery given. */
function recover(principal: unknown, recovery: Partial<RuntimeSourceRecovery>) {
  const row = {
    kind: 'call',
    call: { call: CALL, tenant: tenantA, admission: operationId('op-1'), request: request() },
  }
  return createRuntimeSourceAccess({
    store: { read: async () => ({ kind: 'complete', records: [row] }) } as never,
    sources: {
      recoverBinding: async () => succeed({ principal }),
      guard: { verify: async () => ({ kind: 'trusted' }) },
    } as never,
    access: { guard: { qualify: async () => ({ kind: 'allowed' }) } } as never,
    recovery: {
      project: async (value: unknown) => succeed(personSubject(String(value))),
      resolveSessionWork: async () => fail({ kind: 'denied', action: 'resolve-session-work' }),
      ...recovery,
    },
  })({ tenant: tenantA, call: CALL })
}

describe('the recovery of a call a person made (806)', () => {
  it('resolves the person of the account the source kept, and nothing else', async () => {
    const person = kept('personCalls', 'harness.person-calls')
    const asked: unknown[] = []
    const seen = {
      own: await recover(person, {
        resolvePersonCall: async input => {
          asked.push(input)
          return succeed(ACCOUNT)
        },
      }),
      noResolver: await recover(person, {}),
      otherAccount: await recover(person, { resolvePersonCall: async () => succeed('acc-2') }),
      mixed: await recover(kept('personCalls', 'session'), {}),
    }
    expect(seen).toEqual({
      own: { ok: { tenant: tenantA, call: CALL, principal: ACCOUNT } },
      noResolver: {
        failure: {
          kind: 'unavailable',
          dependency: 'personCalls',
          diagnostic: 'The current stage provider is absent or retired.',
        },
      },
      otherAccount: { failure: { kind: 'denied', action: 'recover' } },
      mixed: {
        failure: {
          kind: 'unavailable',
          dependency: 'invocation-source-principal',
          diagnostic: 'The current stage provider is absent or retired.',
        },
      },
    })
    expect(asked).toEqual([{ tenant: tenantA, account: ACCOUNT }])
  })
})
