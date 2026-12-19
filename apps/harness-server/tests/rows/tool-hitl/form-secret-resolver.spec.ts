import { describe, expect, it } from 'vitest'
import {
  encodeFormSecretRef,
  FormSecretRefSchema,
  type FormSecretTaken,
} from '@omne-harness/human-intervention'
import type { SessionId } from '@omne-harness/session-contract'
import type { SessionScopeOwnership } from '../../../src/entry/session-scope-source.ts'
import { formSecretOf } from '../../../src/rows/tool-hitl/form-secret-resolver.ts'
import type { ToolHitlHolder } from '../../../src/rows/tool-hitl/holder.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const session = 'ses_1' as SessionId
const ref = FormSecretRefSchema.parse({
  card: { request: { tenantRef: 'tenant-a', requestId: 'request-a' }, cardId: 'card-a' },
  field: 'password',
  submission: 'answer-a',
})
const body = encodeFormSecretRef(ref)
const bound: SessionScopeOwnership = { kind: 'bound', tenant, session, generation: 'g1' }

function holder(owner: SessionScopeOwnership, taken: FormSecretTaken) {
  const asked: unknown[] = []
  const hitl: ToolHitlHolder = {
    reservations: () => undefined,
    registrar: () => 'registrar' as never,
    scopeOwners: () => ({ lookup: async () => owner }),
    audience: undefined,
    host: {
      tenant: async () => ({
        kind: 'ready',
        tenant: {
          forms: {
            takeFormSecret: async (principal: unknown, request: unknown) => {
              asked.push({ principal, request })
              return taken
            },
          },
        },
      }),
    } as never,
    bridge: null,
    decidedCards: null,
  }
  return { hitl, asked }
}
const take = (hitl: ToolHitlHolder, input: Partial<{ scope: string; body: string }> = {}) =>
  formSecretOf(
    hitl,
    tenant,
  )({
    scope: input.scope ?? 'scope-1',
    body: input.body ?? body,
    destination: 'https://site.test',
  })

describe('a secret of a form, taken where a browser types it', () => {
  it('is taken by the tenant for the session that holds the scope, for the origin of the input', async () => {
    const { hitl, asked } = holder(bound, { kind: 'secret', text: 'hunter2' })
    expect(await take(hitl)).toEqual({ kind: 'secret', text: 'hunter2', remembered: false })
    expect(asked).toEqual([
      {
        principal: 'registrar',
        request: {
          ref,
          sessionRef: session,
          destination: { kind: 'browser-origin', origin: 'https://site.test' },
        },
      },
    ])
  })

  it('is not taken for a scope of another tenant, or one no session holds', async () => {
    for (const owner of [
      { ...bound, tenant: fixtureTenant('b') },
      { kind: 'unbound' },
      { kind: 'unknown' },
      { kind: 'unavailable' },
    ] satisfies SessionScopeOwnership[]) {
      const { hitl, asked } = holder(owner, { kind: 'secret', text: 'hunter2' })
      expect(await take(hitl)).toEqual({ kind: 'refused', reason: 'no-secret' })
      expect(asked).toEqual([])
    }
  })

  it('says the destination is wrong when the card named another, and nothing else for any other refusal', async () => {
    const answers: readonly [FormSecretTaken, string][] = [
      [{ kind: 'refused', reason: 'other-destination' }, 'wrong-destination'],
      [{ kind: 'refused', reason: 'work-ended' }, 'no-secret'],
      [{ kind: 'refused', reason: 'other-session' }, 'no-secret'],
      [{ kind: 'unavailable', reason: 'secret-custody' } as FormSecretTaken, 'no-secret'],
    ]
    for (const [taken, reason] of answers)
      expect(await take(holder(bound, taken).hitl)).toEqual({ kind: 'refused', reason })
  })

  it('is not taken for a reference or a scope it cannot read', async () => {
    for (const input of [{ body: '!!' }, { scope: '' }]) {
      const { hitl, asked } = holder(bound, { kind: 'secret', text: 'hunter2' })
      expect(await take(hitl, input)).toEqual({ kind: 'refused', reason: 'no-secret' })
      expect(asked).toEqual([])
    }
  })
})
