import { describe, expect, it } from 'vitest'
import type { Consumers, DrbServices } from '@omne-harness/drb-contract'
import type { DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import { standingPrincipalRef } from '@omne-harness/identity'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { drbCallSourceOf, type DrbBindingReads } from '../../../src/rows/tool-bindings/drb.ts'
import {
  SESSION_WORK_COMPONENT,
  type VerifiedSessionWork,
} from '../../../src/rows/tool-runtime/session-work.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const work = {
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant: TENANT,
  work: { owner: SESSION_WORK_OWNER, work: 'session-1' },
} as never
const SERVICES = { manage: {} } as unknown as DrbServices

function source(verified: VerifiedSessionWork, consumers?: Partial<Consumers>) {
  const asked: unknown[] = []
  const reads: DrbBindingReads = {
    async verify(principal, tenant) {
      asked.push([principal, tenant])
      return verified
    },
    services: () => SERVICES,
    ports: () =>
      ({
        current: () => ({ consumers: consumers as Consumers | undefined }),
      }) as unknown as DrbPortsService,
  }
  const made = drbCallSourceOf(reads, {
    principal: 'the-principal',
    tenant: TENANT,
    call: 'call-1',
  })
  return { made, asked }
}

describe('the DRB call source of one tool call', () => {
  it('takes the tenant, the principal and the call from the call, the services from the server', () => {
    const { made } = source({ kind: 'denied' })
    expect([made.tenant, made.principal, made.call, made.services()]).toEqual([
      drbTenantOf(TENANT),
      'the-principal',
      'call-1',
      SERVICES,
    ])
  })

  it('is the verified agent and its session, denied or unavailable as the verification says', async () => {
    const verified = source({ kind: 'session', principal: work, session: 'session-1' })
    expect(await verified.made.caller()).toEqual({
      kind: 'caller',
      agent: standingPrincipalRef(work),
      session: 'session-1',
    })
    expect(verified.asked).toEqual([['the-principal', TENANT]])
    expect(await source({ kind: 'denied' }).made.caller()).toEqual({ kind: 'denied' })
    expect(
      await source({ kind: 'unavailable', diagnostic: 'principal verifier absent' }).made.caller(),
    ).toEqual({ kind: 'unavailable', reason: 'principal verifier absent' })
  })

  it('reads what the verified session selected through the consumers port, and nothing for an unverified one', async () => {
    const selected: unknown[] = []
    const consumers = {
      async selected(tenant: string, session: string) {
        selected.push([tenant, session])
        return { kind: 'read', value: { kind: 'none', emptied: true } } as const
      },
    }
    const verified = source({ kind: 'session', principal: work, session: 'session-1' }, consumers)
    expect(await verified.made.selected()).toEqual({
      kind: 'read',
      value: { kind: 'none', emptied: true },
    })
    expect(selected).toEqual([[drbTenantOf(TENANT), 'session-1']])
    expect(await source({ kind: 'denied' }, consumers).made.selected()).toEqual({
      kind: 'unavailable',
      reason: 'the session of this call is not verified',
    })
    expect(
      await source({ kind: 'session', principal: work, session: 'session-1' }).made.selected(),
    ).toEqual({ kind: 'unavailable', reason: 'nothing reads the selection of sessions now' })
  })
})
