import { resolve } from 'node:path'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  SessionDirectory,
  SessionFailure,
  SessionId,
  SessionListItem,
} from '@omne-harness/session-contract'
import { encodeInstant, parseInstant, type Instant } from '@omne-harness/utc-instant'
import { describe, expect, it } from 'vitest'
import { sessionAccessConfig, sessionListingOf } from '../../../src/rows/session-access/index.ts'

type Reply = Awaited<ReturnType<SessionDirectory<Principal>['list']>>

const call = {
  principal: {} as Principal,
  tenant: {} as TenantId,
  after: null,
  limit: 5,
  filter: {
    relation: null,
    parent: null,
    attendance: null,
    definition: null,
    conversations: false,
    workspace: null,
  },
}
const listCall = { ...call, withWorkspaces: false }
const archivedCall = { ...call, from: null, to: null, by: null, titleContains: null }
const asDirectory = <T extends typeof call>({ filter: _filter, ...rest }: T) => ({
  ...rest,
  filter: {},
})

const text = (instant: Instant | null | undefined) =>
  instant === null || instant === undefined ? instant : encodeInstant(instant)

const item = (over: Partial<SessionListItem> = {}): SessionListItem => ({
  session: 'a'.repeat(64) as SessionId,
  createdAt: '2026-11-13T01:00:00Z',
  lastActivityAt: '2026-11-13T02:00:00.5Z',
  lifecycle: 'dormant',
  title: 'hello',
  archivedAt: null,
  archivedBy: null,
  relation: { kind: 'main' },
  root: 'a'.repeat(64) as SessionId,
  depth: 0,
  attendance: 'attended',
  definition: 'coding',
  workspaces: [],
  toReference: null,
  ...over,
})

function adapted(reply: Reply | 'throw') {
  const asked: unknown[] = []
  const read = async (input: unknown) => {
    asked.push(input)
    if (reply === 'throw') throw new Error('directory fault')
    return reply
  }
  const directory: SessionDirectory<Principal> = { list: read, listArchived: read }
  return { listing: sessionListingOf(directory), asked }
}

describe('sessionListingOf', () => {
  it('hands the call through and gives each row with its times read as instants', async () => {
    const { listing, asked } = adapted({
      ok: {
        items: [item(), item({ createdAt: null, lastActivityAt: null })],
        next: 'n',
        completeness: 'partial',
      },
    })
    const answer = await listing.list(listCall)
    expect(asked).toEqual([asDirectory(call)])
    if (!('ok' in answer)) throw new Error('the page was refused')
    expect(answer.ok).toMatchObject({ next: 'n', completeness: 'partial' })
    const [first, second] = answer.ok.items
    expect(text(first?.createdAt)).toBe('2026-11-13T01:00:00Z')
    expect(text(first?.lastActivityAt)).toBe('2026-11-13T02:00:00.5Z')
    expect(first).toMatchObject({ session: 'a'.repeat(64), lifecycle: 'dormant', title: 'hello' })
    expect(second).toMatchObject({ createdAt: null, lastActivityAt: null })
  })

  it('reads the archive time of an archived item as an instant, and keeps how it was archived', async () => {
    const { listing } = adapted({
      ok: {
        items: [
          item({
            lifecycle: 'archived',
            archivedAt: '2026-11-14T00:00:00.250Z',
            archivedBy: 'auto',
          }),
        ],
        next: null,
        completeness: 'complete',
      },
    })
    const answer = await listing.listArchived(archivedCall)
    if (!('ok' in answer)) throw new Error('the page was refused')
    expect(text(answer.ok.items[0]?.archivedAt)).toBe('2026-11-14T00:00:00.250Z')
    expect(answer.ok.items[0]?.archivedBy).toBe('auto')
  })

  it('puts the time bounds in the clock form, to the millisecond', async () => {
    const { listing, asked } = adapted({ ok: { items: [], next: null, completeness: 'complete' } })
    const from = parseInstant('2026-11-13T01:00:00Z')
    const to = parseInstant('2026-11-13T02:00:00.123456Z')
    if (!from.ok || !to.ok) throw new Error('instant')
    await listing.listArchived({ ...archivedCall, from: from.value, to: to.value, by: 'person' })
    expect(asked).toEqual([
      {
        ...asDirectory(archivedCall),
        from: '2026-11-13T01:00:00.000Z',
        to: '2026-11-13T02:00:00.123Z',
        by: 'person',
      },
    ])
  })

  it('hands the filters of the protocol to the directory, and gives each row what it is to others', async () => {
    const parent = 'b'.repeat(64) as SessionId
    const origin = 'c'.repeat(64) as SessionId
    const { listing, asked } = adapted({
      ok: {
        items: [
          item({
            relation: { kind: 'child', parent },
            root: parent,
            depth: 1,
            attendance: 'unattended',
          }),
          item({ relation: { kind: 'handoff', origin } }),
          item(),
        ],
        next: null,
        completeness: 'complete',
      },
    })
    const filter = {
      relation: 'child',
      parent,
      attendance: 'unattended',
      definition: 'coding',
      conversations: false,
      workspace: 'wsp_shop',
    } as const
    const answer = await listing.list({ ...listCall, filter })
    await listing.listArchived({ ...archivedCall, filter: { ...call.filter, relation: 'handoff' } })
    await listing.list({ ...listCall, filter: { ...call.filter, conversations: true } })
    expect(asked).toMatchObject([
      {
        filter: {
          kind: 'child',
          parent,
          attendance: 'unattended',
          definition: 'coding',
          workspace: 'wsp_shop',
        },
      },
      { filter: { kind: 'handoff' } },
      { filter: { conversations: true } },
    ])
    expect((asked[1] as { filter: object }).filter).toEqual({ kind: 'handoff' })
    expect((asked[2] as { filter: object }).filter).toEqual({ conversations: true })
    if (!('ok' in answer)) throw new Error('the page was refused')
    expect(
      answer.ok.items.map(({ relation, parent: of, origin: from, root, depth, attendance }) => ({
        relation,
        of,
        from,
        root,
        depth,
        attendance,
      })),
    ).toEqual([
      {
        relation: 'child',
        of: parent,
        from: null,
        root: parent,
        depth: 1,
        attendance: 'unattended',
      },
      {
        relation: 'handoff',
        of: null,
        from: origin,
        root: 'a'.repeat(64),
        depth: 0,
        attendance: 'attended',
      },
      {
        relation: 'main',
        of: null,
        from: null,
        root: 'a'.repeat(64),
        depth: 0,
        attendance: 'attended',
      },
    ])
    expect(answer.ok.items[0]?.definition).toBe('coding')
  })

  it.each([
    [{ kind: 'invalid', field: 'cursor', reason: 'foreign' }, 'invalid'],
    [{ kind: 'denied', action: 'list' }, 'denied'],
    [{ kind: 'unavailable', owner: 'x', diagnostic: 'y' }, 'basis-unavailable'],
    [{ kind: 'quarantined', diagnostic: 'x' }, 'basis-unavailable'],
  ] as const)('refuses a failure of Session %j as %s', async (failure, refused) => {
    const { listing } = adapted({ failure: failure as SessionFailure })
    expect(await listing.list(listCall)).toEqual({ refused })
  })

  it.each(['yesterday', '2026-11-13T01:00:00+08:00', '2026-02-30T00:00:00Z'])(
    'refuses a page whose time text %s is no instant, rather than show it as no time',
    async text => {
      const { listing } = adapted({
        ok: { items: [item({ createdAt: text })], next: null, completeness: 'complete' },
      })
      expect(await listing.list(listCall)).toEqual({ refused: 'basis-unavailable' })
    },
  )
})

const journal = { requestJournalFile: resolve('state', 'request-queue.jsonl') }

describe('the list limits of the configuration', () => {
  it('default to 50 and 50', () => {
    expect(sessionAccessConfig.parse(journal)).toMatchObject({
      defaultListLimit: 50,
      maxListLimit: 50,
    })
  })

  it('refuse a default above the bound, which would make every call without a limit invalid', () => {
    const parsed = (limits: object) => sessionAccessConfig.safeParse({ ...journal, ...limits })
    expect(parsed({ defaultListLimit: 51, maxListLimit: 50 }).success).toBe(false)
    expect(parsed({ defaultListLimit: 20, maxListLimit: 100 }).success).toBe(true)
  })
})

describe('the request queue of the configuration', () => {
  it('needs the journal file, as an absolute path', () => {
    expect(sessionAccessConfig.safeParse({}).success).toBe(false)
    expect(
      sessionAccessConfig.safeParse({ requestJournalFile: 'request-queue.jsonl' }).success,
    ).toBe(false)
  })

  it('defaults the bound of a queue to the pending inputs of a session, and gives a retry sequence', () => {
    expect(sessionAccessConfig.parse(journal)).toMatchObject({
      requestQueueLimit: 64,
      requestRetryDelaysMs: [100, 300, 1000, 3000],
    })
  })

  it('refuses a retry sequence without a delay', () => {
    expect(sessionAccessConfig.safeParse({ ...journal, requestRetryDelaysMs: [] }).success).toBe(
      false,
    )
  })
})

describe('where a session belongs', () => {
  const id = (name: string) => name.padEnd(64, '0') as SessionId
  type Standing = Pick<SessionListItem, 'relation' | 'root'> &
    Partial<Pick<SessionListItem, 'title'>>
  // p handed off to q; c is a child of p and g a child of c; m stands alone and has no title yet.
  const ROWS: Readonly<Record<string, Standing>> = {
    p: { relation: { kind: 'main' }, root: id('p') },
    q: { relation: { kind: 'handoff', origin: id('p') }, root: id('q') },
    c: { relation: { kind: 'child', parent: id('p') }, root: id('p'), title: '查清构建为什么慢' },
    g: { relation: { kind: 'child', parent: id('c') }, root: id('p') },
    m: { relation: { kind: 'main' }, root: id('m'), title: null },
  }
  function placed(fault?: SessionFailure['kind']) {
    const asked: unknown[] = []
    const directory = {
      list: async (input: Parameters<SessionDirectory<Principal>['list']>[0]) => {
        asked.push({ reference: input.reference, filter: input.filter, limit: input.limit })
        if (fault !== undefined) return { failure: { kind: fault } as SessionFailure }
        const found = Object.entries(ROWS).filter(([name]) => id(name) === input.reference)
        return {
          ok: {
            items: found.map(([name, row]) => item({ session: id(name), ...row })),
            next: null,
            completeness: 'complete' as const,
          },
        }
      },
      listArchived: async () => ({ failure: { kind: 'unavailable' } as SessionFailure }),
    } as unknown as SessionDirectory<Principal>
    const { place } = sessionListingOf(directory)
    return {
      asked,
      of: (name: string) =>
        place({ principal: call.principal, tenant: call.tenant, session: id(name) }),
    }
  }

  it.each([
    ['a main session', 'm', { conversation: 'm', earlier: null, parent: null, title: null }],
    ['a session that handed off', 'p', { conversation: 'p', earlier: null, parent: null }],
    ['a session handed off to', 'q', { conversation: 'q', earlier: 'p', parent: null }],
    ['a child', 'c', { conversation: 'p', earlier: null, parent: 'p', title: '查清构建为什么慢' }],
    ['a child of a child', 'g', { conversation: 'p', earlier: null, parent: 'c' }],
  ] as const)(
    '%s is placed by its own row: under the root of its tree, with the title the row holds',
    async (_case, name, expected) => {
      const read = placed()
      expect(await read.of(name)).toEqual({
        ok: {
          conversation: id(expected.conversation),
          earlier: expected.earlier === null ? null : id(expected.earlier),
          parent: expected.parent === null ? null : id(expected.parent),
          title: 'title' in expected ? expected.title : 'hello',
        },
      })
      expect(read.asked).toEqual([
        { reference: id(name), filter: { toReference: 'self' }, limit: 1 },
      ])
    },
  )

  it('a session the list does not hold, an archived one, is its own place', async () => {
    expect(await placed().of('z')).toEqual({
      ok: { conversation: id('z'), earlier: null, parent: null, title: null },
    })
  })

  it.each([
    ['denied', 'denied'],
    ['unavailable', 'basis-unavailable'],
    ['invalid', 'basis-unavailable'],
  ] as const)('a directory that answers %s refuses the place as %s', async (fault, refused) => {
    expect(await placed(fault).of('m')).toEqual({ refused })
  })
})
