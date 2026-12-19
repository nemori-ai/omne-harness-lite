import { describe, expect, it, vi } from 'vitest'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { UsageFailure } from '@omne-harness/usage-contract'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import { createBoundUsage, type UsageBindingPorts } from '../../../src/rows/tool-bindings/usage.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}
const A = tenantOf('1')
const B = tenantOf('2')
const work = (tenant: TenantId, session = 'ses_own') => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant,
  work: { owner: SESSION_WORK_OWNER, work: session },
})
const verifier = (principal: unknown) =>
  ({
    async verify() {
      return principal === null ? { kind: 'rejected' } : { kind: 'verified', principal }
    },
  }) as unknown as PrincipalVerifier

const NOW = Date.parse('2026-12-19T08:00:00.000Z')
const RESULT = { total: { calls: 2 }, groups: [], buckets: [], coverage: { sources: ['model'] } }
const PAGE = { entries: [{ unit: 'dispatch-1' }], next: 'ur1.next' }

function world(over: Partial<Record<'query' | 'records', unknown>> = {}) {
  const fns = {
    query: vi.fn(async () => ({ ok: RESULT })),
    records: vi.fn(async () => ({ ok: PAGE })),
    ...over,
  }
  const held = { principal: work(A) as unknown, usage: fns as unknown }
  const ports: UsageBindingPorts = {
    verifier: () => verifier(held.principal),
    usage: () => held.usage as never,
    now: () => NOW,
  }
  const bound = createBoundUsage(
    { principal: work(A), tenant: A, call: 'c', request: {} } as never,
    ports,
  )
  return { bound, fns, held }
}

const WHOLE = { session: null, from: null, to: null } as const
const SUMMED = { zone: 'UTC', bucket: 'none', groupBy: ['model'] } as const
const failing = (failure: UsageFailure) => async () => ({ failure })

describe('the Usage binding of the release', () => {
  it('reads the calling session from its first use up to now when the call names nothing', async () => {
    const { bound, fns } = world()
    const read = {
      session: 'ses_own',
      from: '1970-01-01T00:00:00.000Z',
      to: '2026-12-19T08:00:00.001Z',
    }
    expect(await bound.query({ ...WHOLE, ...SUMMED })).toEqual({ ok: { ...read, result: RESULT } })
    expect(fns.query).toHaveBeenCalledWith({
      principal: work(A),
      tenant: A,
      scope: { kind: 'session', session: 'ses_own' },
      range: { from: read.from, to: read.to },
      zone: 'UTC',
      bucket: 'none',
      groupBy: ['model'],
    })
    expect(await bound.records({ ...WHOLE, cursor: null, limit: 50 })).toEqual({
      ok: { ...read, page: PAGE },
    })
    expect(fns.records).toHaveBeenCalledWith({
      principal: work(A),
      tenant: A,
      scope: { kind: 'session', session: 'ses_own' },
      range: { from: read.from, to: read.to },
      after: null,
      limit: 50,
    })
  })

  it('reads the session and the range the call names, with the call principal and tenant', async () => {
    const { bound, fns } = world()
    const span = {
      session: 'ses_child',
      from: '2026-12-18T00:00:00+08:00',
      to: '2026-12-19T00:00:00+08:00',
    }
    const answer = await bound.query({
      ...span,
      zone: 'Asia/Shanghai',
      bucket: 'hour',
      groupBy: ['source', 'purpose'],
    })
    expect(answer).toMatchObject({ ok: span })
    expect(fns.query).toHaveBeenCalledWith({
      principal: work(A),
      tenant: A,
      scope: { kind: 'session', session: 'ses_child' },
      range: { from: span.from, to: span.to },
      zone: 'Asia/Shanghai',
      bucket: 'hour',
      groupBy: ['source', 'purpose'],
    })
    await bound.records({ ...span, cursor: 'ur1.next', limit: 5 })
    expect(fns.records).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: 'ur1.next', limit: 5 }),
    )
  })

  it.each([
    ['a principal the verifier rejects', null],
    ['a session work principal of another tenant', work(B)],
    ['a principal that is not a session work', { kind: 'login', tenant: A }],
  ])('refuses %s and reads nothing', async (_name, principal) => {
    const { bound, fns, held } = world()
    held.principal = principal
    expect(await bound.query({ ...WHOLE, ...SUMMED })).toEqual({ failure: { kind: 'denied' } })
    expect(await bound.records({ ...WHOLE, cursor: null, limit: 5 })).toEqual({
      failure: { kind: 'denied' },
    })
    // Naming a session does not make up for the principal.
    const named = { ...WHOLE, session: 'ses_other' }
    expect(await bound.query({ ...named, ...SUMMED })).toEqual({ failure: { kind: 'denied' } })
    expect(await bound.records({ ...named, cursor: null, limit: 5 })).toEqual({
      failure: { kind: 'denied' },
    })
    expect(fns.query).not.toHaveBeenCalled()
    expect(fns.records).not.toHaveBeenCalled()
  })

  it('answers unavailable while the usage query is not in the tree', async () => {
    const { bound, held } = world()
    held.usage = undefined
    const failure = { kind: 'unavailable', diagnostic: 'the usage query is not available' }
    expect(await bound.query({ ...WHOLE, ...SUMMED })).toEqual({ failure })
    expect(await bound.records({ ...WHOLE, cursor: null, limit: 5 })).toEqual({ failure })
  })

  it.each([
    [
      { kind: 'unavailable', dependency: { kind: 'source', name: 'model' }, diagnostic: 'down' },
      { kind: 'unavailable', diagnostic: 'source model: down' },
    ],
    [
      { kind: 'unavailable', dependency: { kind: 'session-scope' }, diagnostic: 'no history' },
      { kind: 'unavailable', diagnostic: 'session scope: no history' },
    ],
    [{ kind: 'denied', dependency: { kind: 'source', name: 'tool' } }, { kind: 'denied' }],
    [{ kind: 'not-found', what: 'session' }, { kind: 'not-found' }],
    [
      { kind: 'too-large', limit: 'pages' },
      { kind: 'too-large', limit: 'pages' },
    ],
    [
      { kind: 'invalid', field: 'zone', reason: 'iana-name' },
      { kind: 'invalid', field: 'zone', reason: 'iana-name' },
    ],
    [
      { kind: 'invalid', field: 'groupBy', reason: 'dimensions' },
      { kind: 'invalid', field: 'group_by', reason: 'dimensions' },
    ],
    [
      { kind: 'invalid', field: 'after', reason: 'cursor' },
      { kind: 'invalid', field: 'cursor', reason: 'cursor' },
    ],
    [
      { kind: 'invalid', field: 'scope', reason: 'shape' },
      { kind: 'invalid', field: 'session', reason: 'shape' },
    ],
    [
      { kind: 'unsupported', field: 'scope' },
      { kind: 'invalid', field: 'session', reason: 'unsupported' },
    ],
  ] as const)(
    'passes the failure %j on in the words of the tool, with no numbers',
    async (from, to) => {
      const { bound } = world({ query: failing(from), records: failing(from) })
      expect(await bound.query({ ...WHOLE, ...SUMMED })).toEqual({ failure: to })
      expect(await bound.records({ ...WHOLE, cursor: null, limit: 5 })).toEqual({ failure: to })
    },
  )
})
