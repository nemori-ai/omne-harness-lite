import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { InvalidateWaitSchema, OriginSchema } from '@omne-harness/human-intervention'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { systemTime } from '@omne-harness/time-source'
import { readInstantText } from '../../../src/entry/time.ts'
import type { TrustedCustody } from '../../../src/rows/secret-custody/trusted.ts'
import {
  createToolHitlHost,
  toolOriginWork,
  withFormSweep,
  type HitlApplication,
} from '../../../src/rows/tool-hitl/host.ts'
import { fixtureTenant } from '../../entry/support.ts'

const authority = inProcessPrincipalAuthority()
const alice = fixtureTenant('a')
const textOf = (tenant: TenantId) => {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new Error('fixture tenant')
  return text.value
}
const TENANT = textOf(alice)
function entry() {
  const actor = authority.issuer.issueSystem({ component: 'server-entry' })
  if ('failure' in actor) throw new Error('actor')
  const issued = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: alice,
    work: { owner: 'harness.hitl', work: 'cards' },
  })
  if ('failure' in issued) throw new Error('principal')
  return issued.ok
}
const SLOT = { scope: { kind: 'tenant', tenant: TENANT }, transactionDomain: 'slot' } as const
// A member given as undefined is left out of the origin.
const originOf = (extra: Record<string, unknown>) =>
  OriginSchema.parse(
    Object.fromEntries(
      Object.entries({
        kind: 'tool',
        originRef: 'call-1',
        toolCallRef: 'call-1',
        wait: { owner: 'tool', waitId: 'w', incarnation: 'one', destination: 'harness.hitl' },
        positionRef: 'w',
        adoptionRef: 'v1',
        sessionRef: 'session-1',
        ...extra,
      }).filter(([, value]) => value !== undefined),
    ),
  )

describe('whether the work a card belongs to still goes on', () => {
  const asked: unknown[] = []
  // The ledger read of the slot domain answers with the call record this test stores.
  const workOf = (state: unknown, slots: 'ready' | 'unavailable' | 'absent' = 'ready') =>
    toolOriginWork(
      {
        storage: {
          read: (input: { domain: unknown; handler: string; input: unknown }) => {
            asked.push([input.domain, input.handler, input.input])
            return Promise.resolve(
              state === 'no answer'
                ? { kind: 'unavailable', reason: 'closing' }
                : {
                    kind: 'read',
                    requestKey: 'k',
                    output: {
                      revision: '1',
                      records:
                        state === undefined ? [] : [{ key: 'call', record: { call: { state } } }],
                      definitions: [],
                    },
                  },
            )
          },
        } as never,
        owners: {
          sessions: () => undefined,
          slots: () =>
            slots === 'absent'
              ? undefined
              : {
                  lookup: async () =>
                    slots === 'ready' ? { kind: 'ready', domain: SLOT } : { kind: 'unavailable' },
                },
        } as never,
      },
      TENANT,
    )

  it('a card with no Run belongs to the call that raised it: the call is asked in the domain that keeps it', async () => {
    const running = { phase: 'running', execution: { kind: 'live' } }
    expect(await workOf(running)(originOf({}))).toBe('in-progress')
    expect(asked).toEqual([
      [SLOT, 'tool.ledger.read', { tenant: TENANT, kind: 'call', name: 'call-1', key: 'call' }],
    ])
    const settled = { phase: 'settled', execution: { kind: 'ended' } }
    expect(await workOf(settled)(originOf({}))).toBe('ended')
    expect(await workOf(undefined)(originOf({}))).toBe('ended')
  })

  it('nobody can say when the call cannot be read, its domain is not at hand, or the card names no session, no Run and no call', async () => {
    const running = { phase: 'running', execution: { kind: 'live' } }
    expect(await workOf('no answer')(originOf({}))).toBe('unknown')
    expect(await workOf(running, 'unavailable')(originOf({}))).toBe('unknown')
    expect(await workOf(running, 'absent')(originOf({}))).toBe('unknown')
    expect(await workOf(running)(originOf({ sessionRef: undefined }))).toBe('unknown')
    expect(
      await workOf(running)(originOf({ kind: 'agent-extension', toolCallRef: undefined })),
    ).toBe('unknown')
    // A card of a Run is asked of the session's domain; none is at hand here.
    expect(await workOf(running)(originOf({ runRef: 'run-1' }))).toBe('unknown')
    expect(await toolOriginWork({ storage: {} as never }, TENANT)(originOf({}))).toBe('unknown')
  })
})

describe('the form secrets of a tenant on the HITL host', () => {
  const hostOf = (custody?: () => TrustedCustody | undefined) =>
    createToolHitlHost({
      storage: {} as never,
      domains: {
        lookup: async ({ tenant }) => ({
          kind: 'ready',
          domain: { scope: { kind: 'tenant', tenant }, transactionDomain: `hitl:${tenant}` },
        }),
      },
      combination: { combinationVersion: 'v', manifestDigest: 'd' },
      verifier: () => authority.verifier,
      standing: () => ({ read: async () => ({ kind: 'not-member', evidence: {} }) as never }),
      reservations: () => ({}) as never,
      now: () => readInstantText(systemTime()),
      ...(custody === undefined ? {} : { custody }),
    })
  const formsOf = async (host: ReturnType<typeof hostOf>) => {
    const at = await host.tenant(TENANT)
    if (at.kind !== 'ready') throw new Error(`tenant is ${at.kind}`)
    return at.tenant.forms
  }

  it('keeps them in the custody the assembly gives, taken at each call', async () => {
    const created = createSecretVault({
      keys: UNPROTECTED,
      path: join(realpathSync(mkdtempSync(join(tmpdir(), 'host-forms-'))), 'vault.json'),
    })
    if (created.kind !== 'open') throw new Error(`vault: ${created.kind}`)
    let custody: TrustedCustody | undefined
    const forms = await formsOf(hostOf(() => custody))
    expect(await forms.sweepFormSecrets(entry())).toEqual({
      kind: 'unavailable',
      reason: 'secret-custody',
    })
    custody = created.vault
    expect(await forms.sweepFormSecrets(entry())).toEqual({ kind: 'swept', removed: 0, kept: 0 })
    expect(await (await formsOf(hostOf())).sweepFormSecrets(entry())).toEqual({
      kind: 'unavailable',
      reason: 'secret-custody',
    })
  })

  it('sweeps after a wait was invalidated, and answers what the invalidation answered', async () => {
    const done: string[] = []
    const access = entry()
    const command = InvalidateWaitSchema.parse({
      protocol: 'hitl/1',
      operation: { tenantRef: TENANT, actorRef: 'actor', operationId: 'end' },
      waitRef: { owner: 'tool', waitId: 'w', incarnation: 'one', destination: 'harness.hitl' },
      terminalEvidenceRef: 'ended',
      reason: 'origin-terminal',
    })
    const answer = {
      kind: 'invalidated',
      affected: 1,
      revision: '1',
      operationRef: command.operation,
    }
    const swept = withFormSweep(
      {
        invalidateWait: async (...args: unknown[]) => {
          done.push('invalidated')
          expect(args).toEqual([access, command])
          return answer
        },
      } as unknown as HitlApplication,
      {
        sweepFormSecrets: async by => {
          done.push('swept')
          expect(by).toBe(access)
          return { kind: 'swept', removed: 0, kept: 0 }
        },
      },
    )
    expect(await swept.invalidateWait(access, command)).toBe(answer)
    expect(done).toEqual(['invalidated', 'swept'])
  })
})
