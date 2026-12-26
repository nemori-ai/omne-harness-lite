import type { Context } from '@deepseek-ai/cordis'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { DRIVEN_WORK_NEED, workLinesKey } from '@omne-harness/session-cordis-contract/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { attendanceOf } from '../../src/entry/listed-work.ts'
import { holdListing } from '../../src/entry/official-listing.ts'
import { listedWorkIn } from '../../src/rows/runtime-context-tenant-scope/listed-work.ts'
import { tenantScopePrincipalsKey } from '../../src/entry/tenant-scope-principals.ts'

const organization = organizationCodec.parse(`org_${'a'.repeat(26)}`)
const account = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!organization.ok || !account.ok) throw new Error('fixture tenant')
const AT = { tenant: tenant(organization.value, account.value), session: 's-2' as SessionId }
const NEED = DRIVEN_WORK_NEED
const ACTS = { kind: 'acts', line: 's-1' }

type Entry = Readonly<{ kind: string; value?: unknown }>
type World = Readonly<{
  entries?: readonly Entry[] | 'unbound' | 'denied' | 'throws'
  voice?: object
  absent?: 'scope' | 'principals'
}>
function tree({ entries = [], voice = ACTS, absent }: World): Context {
  const read = async () => {
    if (entries === 'throws') throw new Error('gone')
    if (entries === 'denied') return fail({ kind: 'denied' })
    const missing = { blocks: [], needs: entries === 'unbound' ? [NEED] : [] }
    return succeed({ entries: entries === 'unbound' ? [] : entries, missing })
  }
  const services: Record<string, object> = {
    ...(absent !== 'scope' && { [runtimeContextTenantScopeKey]: { read } }),
    ...(absent !== 'principals' && { [tenantScopePrincipalsKey]: { forTenant: () => ({}) } }),
    [workLinesKey]: { voiceOf: async () => voice },
  }
  const ctx = { get: (key: string) => services[key] } as unknown as Context
  return Object.assign(ctx, { root: ctx })
}
const list = (...lines: readonly string[]): Entry => ({
  kind: 'value',
  value: lines.map(line => ({ line, says: `${line} goes on` })),
})
const listed = (world: World) => listedWorkIn(tree(world))(AT, NEED)
const NOT_LISTED = { kind: 'not-listed' }

describe('whether the work of a session is on a list', () => {
  it('is asked by the line of the work, in the session that goes on with it', async () => {
    expect(await listed({ entries: [list('s-0', 's-1')] })).toEqual({
      kind: 'listed',
      says: 's-1 goes on',
    })
    expect(await listed({ entries: [list('s-2')] })).toEqual(NOT_LISTED)
    const moved = { kind: 'moved', to: 's-3' }
    expect(await listed({ entries: [list('s-1')], voice: moved })).toEqual(NOT_LISTED)
    expect(await listed({ entries: [list('s-0'), list('s-1')] })).toMatchObject({ kind: 'listed' })
  })

  it('is asked of the scope of the tenant, as its coordinator and for that need alone, by the same request each time', async () => {
    const asked: unknown[][] = []
    const read = async (...input: unknown[]) => {
      asked.push(input)
      return succeed({ entries: [], missing: { blocks: [], needs: [] } })
    }
    const services: Record<string, object> = {
      [runtimeContextTenantScopeKey]: { read },
      [tenantScopePrincipalsKey]: { forTenant: (of: unknown) => ({ of }) },
    }
    const ctx = { get: (key: string) => services[key] } as unknown as Context
    const of = listedWorkIn(Object.assign(ctx, { root: ctx }))
    await of(AT, NEED)
    await of(AT, NEED)
    await of(AT, 'x.other')
    const request = (need: string) => ({ consumer: 'coordinator', blocks: [], needs: [need] })
    expect(asked[0]).toEqual([{ of: AT.tenant }, AT.tenant, request(NEED)])
    expect(asked[1]?.[2]).toBe(asked[0]?.[2])
    expect(asked[2]?.[2]).toEqual(request('x.other'))
  })

  it('is no for an empty list without asking which work the session is of', async () => {
    expect(await listed({ entries: [list()], voice: { kind: 'unavailable' } })).toEqual(NOT_LISTED)
  })

  it.each<[string, World]>([
    ['a list has no value', { entries: [{ kind: 'none' }] }],
    ['a list cannot be read', { entries: [list('s-1'), { kind: 'unknown' }] }],
    ['a list is not in shape', { entries: [{ kind: 'value', value: ['s-1'] }] }],
    ['the scope refuses', { entries: 'denied' }],
    ['the scope throws', { entries: 'throws' }],
    ['the scope is not here', { absent: 'scope' }],
    ['who reads it is not here', { absent: 'principals' }],
    ['the work of the session is not known', { entries: [list('s-1')], voice: { kind: 'none' } }],
  ])('is not known, and never no, while %s', async (_why, world) => {
    expect(await listed(world)).toMatchObject({ kind: 'unavailable' })
  })

  it('is no where nobody answers the need, and not known where the deployment lists who does', async () => {
    expect(await listed({ entries: 'unbound' })).toEqual(NOT_LISTED)
    const ctx = tree({ entries: 'unbound' })
    holdListing(ctx, { keysAt: () => [], supplies: need => need === NEED })
    expect(await listedWorkIn(ctx)(AT, NEED)).toMatchObject({ kind: 'unavailable' })
  })
})

describe('how a round of a session is attended', () => {
  const of = (entries: NonNullable<World['entries']>, standing: 'attended' | 'unattended') =>
    attendanceOf(listedWorkIn(tree({ entries })), AT, standing)

  it('is unattended while somebody drives its work, as made otherwise, and no basis while that cannot be told', async () => {
    expect(await of([list('s-1')], 'attended')).toEqual({ ok: 'unattended' })
    expect(await of([list('s-9')], 'attended')).toEqual({ ok: 'attended' })
    expect(await of([{ kind: 'unknown' }], 'attended')).toHaveProperty('failure')
    expect(await of([{ kind: 'unknown' }], 'unattended')).toEqual({ ok: 'unattended' })
  })
})
