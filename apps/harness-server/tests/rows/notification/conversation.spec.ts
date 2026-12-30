import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { conversationOf } from '../../../src/rows/notification/conversation.ts'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'

const TENANT = JSON.stringify({
  organization: 'org_00000000000000000000000000',
  account: 'acc_00000000000000000000000001',
})
const DOWN = { failure: { kind: 'unavailable' } }

type Given = Readonly<{ work?: unknown; issued?: unknown; up?: boolean; principals?: boolean }>
function asked({ work, issued = { ok: 'as itself' }, up = true, principals = true }: Given) {
  const seen: unknown[] = []
  const readWork = async (access: unknown) => {
    seen.push(access)
    if (work instanceof Error) throw work
    return work
  }
  const ctx = {
    intercept: () => ({ get: () => (up ? { work: { readWork } } : undefined) }),
  } as unknown as Context & { root: Context }
  Object.assign(ctx, { root: ctx })
  const issuer = {
    forSession: async (who: unknown) => {
      seen.push(who)
      return issued
    },
  }
  Object.assign(toolRuntimeHolder(ctx), {
    workPrincipals: () => (principals ? issuer : undefined),
  })
  return { seen, of: (tenant = TENANT) => conversationOf(ctx)(tenant, 'child') }
}

describe('the conversation a session works for', () => {
  it('is the one at the top of those that dispatched it, read as the session itself of that tenant', async () => {
    const { of, seen } = asked({ work: { ok: { tree: { root: 'top' } } } })
    expect(await of()).toBe('top')
    const tenant = tenantCodec.parse(TENANT)
    const at = { tenant: tenant.ok && tenant.value, session: 'child' }
    expect(seen).toEqual([
      { actor: 'coordinator', ...at },
      { principal: 'as itself', opensAtRest: true, ...at },
    ])
  })

  it('is itself when nobody dispatched it', async () => {
    expect(await asked({ work: { ok: {} } }).of()).toBe('child')
  })

  it.each<readonly [string, Given]>([
    ['the work cannot be read', { work: DOWN }],
    ['reading it fails', { work: new Error('gone') }],
    ['the session service is not up', { up: false }],
    ['nobody issues its principal', { principals: false }],
    ['its principal is refused', { issued: DOWN }],
  ])('is itself when %s, never a guess at another', async (_why, given) => {
    expect(await asked({ work: { ok: { tree: { root: 'top' } } }, ...given }).of()).toBe('child')
  })

  it('is itself, and nothing is asked, for a tenant it cannot read', async () => {
    const { of, seen } = asked({ work: { ok: { tree: { root: 'top' } } } })
    expect(await of('no tenant')).toBe('child')
    expect(seen).toEqual([])
  })
})
