import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionListItem } from '@omne-harness/session-contract'
import type { Enclosing } from '@omne-harness/workspace-contract'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import {
  createBoundSessions,
  type SessionsBindingPorts,
} from '../../../src/rows/tool-bindings/sessions.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}
const A = tenantOf('1')
const work = (tenant: TenantId, session = 'ses_own') => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant,
  work: { owner: SESSION_WORK_OWNER, work: session },
})
const item = (session: string): SessionListItem =>
  ({
    session,
    createdAt: '2026-11-18T09:00:00.000Z',
    lastActivityAt: '2026-11-18T10:00:00.000Z',
    lifecycle: 'open',
    title: `title of ${session}`,
    archivedAt: null,
    archivedBy: null,
    relation: { kind: 'child', parent: 'ses_parent' },
    root: 'ses_parent',
    depth: 1,
    attendance: 'unattended',
    definition: 'coding',
    toReference: null,
  }) as unknown as SessionListItem
const verifier = (principal: unknown) =>
  ({
    async verify() {
      return principal === null ? { kind: 'rejected' } : { kind: 'verified', principal }
    },
  }) as unknown as PrincipalVerifier

function world(
  over: Partial<Record<'list' | 'listArchived' | 'begin' | 'next' | 'search', unknown>> = {},
) {
  const fns = {
    list: vi.fn(async () => ({
      ok: { items: [item('ses_own')], next: null, completeness: 'complete' },
    })),
    listArchived: vi.fn(async () => ({ ok: { items: [], next: null, completeness: 'complete' } })),
    begin: vi.fn(async () => ({
      ok: {
        entries: [{ id: '1', kind: 'message.user', payload: { kind: 'object', entries: [] } }],
        next: null,
        exhausted: true,
      },
    })),
    next: vi.fn(async () => ({ ok: { entries: [], next: null, exhausted: true } })),
    search: vi.fn(async () => ({
      ok: {
        hits: [
          {
            session: 'ses_b',
            segment: 2,
            position: 'e-9',
            kind: 'message.user',
            at: Date.parse('2026-11-18T10:00:00.000Z'),
            title: 'Kernel',
            snippet: { before: 'a ', match: 'x', after: ' b ', rest: [{ match: 'y', after: '.' }] },
          },
        ],
        next: null,
        complete: false,
        incomplete: { reason: 'budget', behind: 1, progress: null },
        nowhere: ['z'],
        unplaced: 0,
      },
    })),
    ...over,
  }
  const principal = { value: work(A) as unknown }
  const ports: SessionsBindingPorts = {
    verifier: () => verifier(principal.value),
    directory: () => ({ list: fns.list, listArchived: fns.listArchived }) as never,
    history: () => ({ begin: fns.begin, next: fns.next }) as never,
    search: () => ({ search: fns.search }) as never,
    instances: () => ({ enclosing: async () => ({ kind: 'none' }) }),
  }
  const bound = createBoundSessions(
    { principal: work(A), tenant: A, call: 'c', request: {} } as never,
    ports,
  )
  return { bound, fns, principal, ports }
}

const EVERYWHERE = {
  content: { kind: 'literals', all: ['x'], caseSensitive: false },
  sessions: null,
  segment: null,
  archived: 'all',
  from: null,
  to: null,
  kinds: [],
  parts: [],
  cursor: null,
  limit: 20,
} as const
const ANY = { relation: null, parent: null, attendance: null, definition: null } as const

describe('the Sessions binding of the release', () => {
  it('reads with the call principal and tenant, never with anything the model gave', async () => {
    const { bound, fns } = world()
    await bound.list({ ...ANY, archived: false, title: null, cursor: 'c-1', limit: 5 })
    expect(fns.list).toHaveBeenCalledWith({
      principal: work(A),
      tenant: A,
      after: 'c-1',
      limit: 5,
      filter: {},
    })
    await bound.list({ ...ANY, archived: false, title: 'trip', cursor: null, limit: 5 })
    expect(fns.list).toHaveBeenLastCalledWith(expect.objectContaining({ titleContains: 'trip' }))
    await bound.list({ ...ANY, archived: true, title: 'trip', cursor: null, limit: 5 })
    expect(fns.listArchived).toHaveBeenCalledWith(
      expect.objectContaining({ principal: work(A), tenant: A, titleContains: 'trip' }),
    )
    await bound.read({ session: 'ses_b', cursor: null, direction: 'backward', pageBytes: 100 })
    expect(fns.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: work(A),
        tenant: A,
        session: 'ses_b',
        direction: 'backward',
        pageBytes: 100,
      }),
    )
    await bound.read({ session: 'ses_b', cursor: 'k-2', direction: 'forward', pageBytes: 100 })
    expect(fns.next).toHaveBeenCalledWith({
      principal: work(A),
      tenant: A,
      session: 'ses_b',
      cursor: 'k-2',
    })
  })

  it('reads after a position the call gives: forward from that entry, and a position Session refuses is refused as `after`', async () => {
    const { bound, fns } = world()
    const ask = { session: 'ses_b', cursor: null, direction: 'forward', pageBytes: 100 } as const
    await bound.read(ask)
    expect(fns.begin).toHaveBeenLastCalledWith(expect.objectContaining({ from: null }))
    await bound.read({ ...ask, after: '94' })
    expect(fns.begin).toHaveBeenLastCalledWith(
      expect.objectContaining({ session: 'ses_b', from: '94', direction: 'forward' }),
    )
    const refused = { kind: 'invalid', field: 'from', reason: 'not an entry of this session' }
    const strict = world({ begin: async () => ({ failure: refused }) })
    expect(await strict.bound.read({ ...ask, after: 'nope' })).toEqual({
      failure: { ...refused, field: 'after' },
    })
    expect(await strict.bound.read(ask)).toEqual({ failure: refused })
    const other = { kind: 'invalid', field: 'pageBytes', reason: 'too small' }
    const small = world({ begin: async () => ({ failure: other }) })
    expect(await small.bound.read({ ...ask, after: '94' })).toEqual({ failure: other })
  })

  it('reads around a position: from two messages before it on, with the entry itself in it (SH-14)', async () => {
    const kinds = [
      'session.opened',
      'message.user',
      'run.started',
      'message.assistant',
      'message.tool',
    ]
    const log = Array.from({ length: 12 }, (_, at) => ({
      id: String(at + 1),
      kind: at === 5 ? 'session.opened' : kinds[1 + (at % 4)]!,
      payload: { kind: 'object', entries: [] },
    }))
    const begin = vi.fn(async (asked: { from: string | null; direction: string }) => {
      const from = asked.from === null ? null : Number(asked.from)
      const forward = asked.direction === 'forward'
      const entries = forward
        ? log.filter(entry => Number(entry.id) > (from ?? 0)).slice(0, 4)
        : log.filter(entry => Number(entry.id) < (from ?? 99)).toReversed()
      const earliest = forward ? entries[0] : entries.at(-1)
      const segment = Number(earliest?.id ?? 1) >= 6 ? 2 : 1
      return { ok: { entries, next: 'k-9', exhausted: false, segment } }
    })
    const { bound } = world({ begin })
    const ask = { session: 's', cursor: null, direction: 'forward', pageBytes: 100 } as const
    const around = async (at: string) => {
      const read = await bound.read({ ...ask, at })
      if ('failure' in read) throw new Error(JSON.stringify(read.failure))
      return read.ok.entries.map(({ position, segment }) => `${position}/${String(segment)}`)
    }
    expect(await around('8')).toEqual(['5/1', '6/2', '7/2', '8/2', '9/2'])
    expect(await around('11')).toEqual(['8/2', '9/2', '10/2', '11/2', '12/2'])
    expect(await around('1')).toEqual(['1/1', '2/1', '3/1', '4/1'])
    const refused = { kind: 'invalid', field: 'from', reason: 'not an entry of this session' }
    const strict = world({ begin: async () => ({ failure: refused }) })
    expect(await strict.bound.read({ ...ask, at: 'nope' })).toEqual({
      failure: { ...refused, field: 'at' },
    })
  })

  it('reads and searches one session of a conversation when the call asks for one, and says of each entry which it is of', async () => {
    const entry = (id: number, kind = 'message.user') => ({
      id: String(id),
      kind,
      payload: { kind: 'object', entries: [] },
    })
    const rows = [entry(4), entry(5, 'session.opened'), entry(6), entry(9, 'session.opened')]
    const paged = async (entries: readonly object[], segment?: number) => {
      const page = { entries, next: null, exhausted: true, ...(segment && { segment }) }
      const { bound, fns } = world({ begin: vi.fn(async () => ({ ok: page })) })
      const ask = { session: 'ses_b', cursor: null, direction: 'forward', pageBytes: 9 } as const
      const read = await bound.read({ ...ask, segment: 2 })
      expect(fns.begin).toHaveBeenCalledWith(expect.objectContaining({ segment: 2, from: null }))
      if ('failure' in read) throw new Error('the read failed')
      return read.ok.entries.map(item => item.segment)
    }
    expect(await paged(rows)).toEqual([1, 2, 2, 3])
    expect(await paged(rows, 4)).toEqual([4, 5, 5, 6])
    expect(await paged(rows.toReversed(), 4)).toEqual([6, 5, 5, 4])
    expect(await paged(rows.slice(1), 2)).toEqual([2, 2, 3])
    expect(await paged(rows.slice(1).toReversed(), 2)).toEqual([3, 2, 2])
    expect(await paged([])).toEqual([])
    const { bound, fns } = world()
    await bound.search({
      content: { kind: 'literals', all: ['x'], caseSensitive: false },
      sessions: ['ses_b'],
      segment: 2,
      archived: 'all',
      from: null,
      to: null,
      kinds: [],
      parts: [],
      workspace: null,
      cursor: null,
      limit: 20,
    })
    const scope = { kind: 'sessions', sessions: ['ses_b'], segment: 2 }
    expect(fns.search).toHaveBeenCalledWith(
      expect.objectContaining({ query: expect.objectContaining({ scope }) }),
    )
  })

  it('asks for the prefix of a forked session only when the call does, and hands on whose entries a page holds', async () => {
    const page = { entries: [], next: 'k-2', exhausted: false, from: 'ses_parent' }
    const begin = vi.fn(async (input: { inherited?: true }) => ({
      ok: input.inherited === true ? page : { entries: [], next: null, exhausted: true },
    }))
    const { bound } = world({ begin })
    const ask = { session: 'ses_b', cursor: null, direction: 'forward', pageBytes: 100 } as const
    const plain = await bound.read(ask)
    expect(begin.mock.calls[0]?.[0]).not.toHaveProperty('inherited')
    expect(plain).toEqual({ ok: { entries: [], next: null, exhausted: true } })
    const inherited = await bound.read({ ...ask, inherited: true })
    expect(begin.mock.calls[1]?.[0]).toMatchObject({ inherited: true, direction: 'forward' })
    expect(inherited).toEqual({ ok: page })
  })

  it('narrows both lists by what the call gives, and gives each session what it is to others', async () => {
    const { bound, fns } = world()
    const given = {
      relation: 'child',
      parent: 'ses_a',
      attendance: 'unattended',
      definition: 'coding',
    } as const
    const filter = {
      kind: 'child',
      parent: 'ses_a',
      attendance: 'unattended',
      definition: 'coding',
    }
    await bound.list({ ...given, archived: false, title: null, cursor: null, limit: 5 })
    expect(fns.list).toHaveBeenLastCalledWith(expect.objectContaining({ filter }))
    await bound.list({
      ...ANY,
      relation: 'handoff',
      archived: true,
      title: null,
      cursor: null,
      limit: 5,
    })
    expect(fns.listArchived).toHaveBeenLastCalledWith(
      expect.objectContaining({ filter: { kind: 'handoff' } }),
    )
    const page = await bound.list({ ...ANY, archived: false, title: null, cursor: null, limit: 5 })
    if (!('ok' in page)) throw new Error('the list failed')
    expect(page.ok.items[0]).toMatchObject({
      relation: 'child',
      parent: 'ses_parent',
      origin: null,
      depth: 1,
      attendance: 'unattended',
      definition: 'coding',
    })
  })

  it('denies before any read when the principal is not a verified work principal of the tenant', async () => {
    const { bound, fns, principal } = world()
    principal.value = null
    expect(
      await bound.list({ ...ANY, archived: false, title: null, cursor: null, limit: 5 }),
    ).toEqual({
      failure: { kind: 'denied' },
    })
    expect(
      await bound.read({ session: 's', cursor: null, direction: 'forward', pageBytes: 1 }),
    ).toEqual({
      failure: { kind: 'denied' },
    })
    expect(fns.list).not.toHaveBeenCalled()
    expect(fns.begin).not.toHaveBeenCalled()
  })

  it('maps what the session answers into one failure each', async () => {
    const cases = [
      [{ kind: 'denied', action: 'x' }, { kind: 'denied' }],
      [{ kind: 'not-found' }, { kind: 'not-found' }],
      [
        { kind: 'invalid', field: 'cursor', reason: 'stale' },
        { kind: 'invalid', field: 'cursor', reason: 'stale' },
      ],
      [
        { kind: 'unavailable', owner: 's', diagnostic: 'down' },
        { kind: 'unavailable', diagnostic: 'down' },
      ],
      [
        { kind: 'quarantined', diagnostic: 'q' },
        { kind: 'unavailable', diagnostic: 'the session answered quarantined' },
      ],
    ] as const
    for (const [given, answer] of cases) {
      const { bound } = world({ begin: async () => ({ failure: given }) })
      expect(
        await bound.read({ session: 's', cursor: null, direction: 'forward', pageBytes: 1 }),
      ).toEqual({
        failure: answer,
      })
    }
  })

  it('shows one session by walking the open list and then the archived one', async () => {
    const { bound, fns } = world({
      list: vi.fn(async ({ after }: { after: string | null }) => ({
        ok:
          after === null
            ? { items: [item('ses_1')], next: 'p-2', completeness: 'complete' }
            : { items: [item('ses_2')], next: null, completeness: 'complete' },
      })),
      listArchived: vi.fn(async () => ({
        ok: { items: [item('ses_old')], next: null, completeness: 'complete' },
      })),
    })
    expect(await bound.show('ses_2')).toMatchObject({
      ok: { session: 'ses_2', title: 'title of ses_2' },
    })
    expect(await bound.show('ses_old')).toMatchObject({ ok: { session: 'ses_old' } })
    expect(await bound.show('ses_none')).toEqual({ failure: { kind: 'not-found' } })
    expect(fns.listArchived).toHaveBeenCalled()
  })

  it('stops walking after its page budget and says so', async () => {
    const { bound } = world({
      list: async () => ({
        ok: { items: [item('ses_x')], next: 'more', completeness: 'complete' },
      }),
    })
    expect(await bound.show('ses_none')).toEqual({ failure: { kind: 'limited' } })
  })

  it('reads the payload as plain JSON and searches the tenant with instants in and out', async () => {
    const { bound, fns } = world()
    expect(
      await bound.read({ session: 's', cursor: null, direction: 'forward', pageBytes: 1 }),
    ).toEqual({
      ok: {
        entries: [{ position: '1', kind: 'message.user', payload: {}, segment: 1 }],
        next: null,
        exhausted: true,
      },
    })
    const found = await bound.search({
      content: { kind: 'literals', all: ['x'], caseSensitive: false },
      sessions: null,
      segment: null,
      archived: 'all',
      from: '2026-11-18T00:00:00Z',
      to: null,
      kinds: [],
      parts: [],
      workspace: null,
      cursor: null,
      limit: 20,
    })
    expect(fns.search).toHaveBeenCalledWith(
      expect.objectContaining({
        principal: work(A),
        tenant: A,
        pageSize: 20,
        query: expect.objectContaining({
          scope: { kind: 'tenant' },
          from: Date.parse('2026-11-18T00:00:00Z'),
          to: null,
          modelReadable: 'only',
        }),
      }),
    )
    expect(found).toEqual({
      ok: {
        hits: [
          {
            session: 'ses_b',
            segment: 2,
            position: 'e-9',
            kind: 'message.user',
            at: '2026-11-18T10:00:00.000Z',
            title: 'Kernel',
            text: 'a x b y.',
          },
        ],
        next: null,
        complete: false,
        incomplete: 'budget',
        nowhere: ['z'],
        languages: [],
        unplaced: 0,
      },
    })
  })

  it('searches by the id of a workspace, given as it is or by a directory the workspace holds', async () => {
    const { ports, fns } = world()
    const id = `wsp_${'0'.repeat(25)}1`
    const workspace = workspaceCodec.parse(id)
    if (!workspace.ok) throw new Error('fixture: workspace')
    const here = realpathSync(tmpdir())
    const held = {
      kind: 'located',
      workspace: workspace.value,
      instance: 'i',
      address: here,
    } as never
    const asked = async (given: string, enclosing: () => Promise<Enclosing>) => {
      const bound = createBoundSessions(
        { principal: work(A), tenant: A, call: 'c', request: {} } as never,
        { ...ports, instances: () => ({ enclosing }) },
      )
      return bound.search({ ...EVERYWHERE, workspace: given })
    }
    const none = async () => ({ kind: 'none' }) as const
    const search = fns.search as ReturnType<typeof vi.fn>
    const by = () => search.mock.lastCall?.[0] as unknown
    await asked('wsp_as-it-is', () => Promise.reject(new Error('not asked for an id')))
    expect(by()).toMatchObject({ query: { workspace: 'wsp_as-it-is' } })
    await asked(here, async () => held)
    expect(by()).toMatchObject({ query: { workspace: id } })
    expect(fns.search).toHaveBeenCalledTimes(2)
    for (const given of [here, join(here, 'no-such-directory-here')])
      expect(await asked(given, none)).toMatchObject({
        failure: { kind: 'invalid', field: 'workspace' },
      })
    const unread = async () => ({ kind: 'unavailable', diagnostic: 'store' }) as const
    expect(await asked(here, unread)).toEqual({ failure: await unread() })
    expect(fns.search).toHaveBeenCalledTimes(2)
  })

  it('answers unavailable when a read face is not there', async () => {
    const { ports } = world()
    const bound = createBoundSessions(
      { principal: work(A), tenant: A, call: 'c', request: {} } as never,
      {
        ...ports,
        directory: () => undefined,
        search: () => undefined,
      },
    )
    expect(
      await bound.list({ ...ANY, archived: false, title: null, cursor: null, limit: 1 }),
    ).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(
      await bound.search({
        content: { kind: 'regex', pattern: 'x', caseSensitive: true },
        sessions: ['s'],
        segment: null,
        archived: 'all',
        from: null,
        to: null,
        kinds: [],
        parts: [],
        workspace: null,
        cursor: null,
        limit: 1,
      }),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
  })
})
