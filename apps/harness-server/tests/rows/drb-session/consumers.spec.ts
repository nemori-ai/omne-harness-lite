import { describe, expect, it } from 'vitest'
import type { DrbId, ResourceRef } from '@omne-harness/drb-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  SessionDirectory,
  SessionId,
  SessionLineId,
  SessionListItem,
  SessionListPage,
  WorkSnapshot,
  WorkStanding,
} from '@omne-harness/session-contract'
import type { DrbTargetCheck, WorkspaceTargets } from '@omne-harness/session-access'
import {
  commandDigest,
  deriveSessionOperation,
  type SessionManagement,
} from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import { sessionConsumers, type ConsumerReads } from '../../../src/rows/drb-session/consumers.ts'
import {
  sessionSide,
  workFactsOf,
  type SessionSidePorts,
  type SessionStands,
} from '../../../src/rows/drb-session/session-side.ts'
import { drbEvidence, drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = drbTenantOf(fixtureTenant('a'))!
const DRB = 'drb_aaaaaaaa' as DrbId
const OTHER_DRB = 'drb_bbbbbbbb' as DrbId
const SYSTEM = 'drb-system'

function item(session: string, lastActivityAt: string | null): SessionListItem {
  return {
    session: session as SessionId,
    createdAt: '2026-11-30T09:00:00.000Z',
    lastActivityAt,
    lifecycle: 'dormant',
    title: null,
    archivedAt: null,
    archivedBy: null,
    relation: { kind: 'main' },
    root: session as SessionId,
    depth: 0,
    attendance: 'attended',
    definition: 'coding',
    toReference: null,
  } as SessionListItem
}

const selecting = (drb: string | null, busy = false): SessionStands => ({
  kind: 'there',
  archived: false,
  busy,
  selected: drb === null ? { kind: 'none', emptied: false } : { kind: 'drb', drb: drb as DrbId },
})

type World = Readonly<{
  pages: readonly SessionListPage[] | 'refused'
  works: Readonly<Record<string, SessionStands | 'away'>>
  standing?: WorkStanding
}>

type Listing = Parameters<SessionDirectory<unknown>['list']>[0]

function reads(world: World) {
  const listed: Pick<Listing, 'principal' | 'filter'>[] = []
  const asked: string[] = []
  const list = async ({ principal, after, filter }: Listing) => {
    listed.push({ principal, ...(filter === undefined ? {} : { filter }) })
    if (world.pages === 'refused') return fail({ kind: 'denied' })
    const page = world.pages[after === null ? 0 : Number(after)]
    return succeed(page!)
  }
  const directory = { list, listArchived: list } as unknown as SessionDirectory<unknown>
  const port: ConsumerReads = {
    system: SYSTEM,
    directory: () => directory,
    session: {
      async stands(_tenant, session) {
        asked.push(session)
        const stands = world.works[session]
        if (stands === undefined) return { kind: 'read', value: { kind: 'absent' } }
        return stands === 'away'
          ? { kind: 'unavailable', reason: `session ${session} answered unavailable` }
          : { kind: 'read', value: stands }
      },
      self: async () => ({ principal: 'the-session' }),
      held: async () => ({ kind: 'read', value: [] }),
      note: async () => ({ kind: 'done' }) as const,
      select: async () => ({ kind: 'unknown' }),
    },
    lines: { standing: async () => world.standing ?? { kind: 'none' } },
    targets: { check: async () => ({ kind: 'unavailable' }) },
    workspaces: () => undefined,
  }
  return { port, listed, asked }
}

const page = (
  items: readonly SessionListItem[],
  next: string | null = null,
  completeness: SessionListPage['completeness'] = 'complete',
): SessionListPage => ({ items, next, completeness })

describe('whether a session works now, as Session itself judges whether a Run goes on or can start', () => {
  const work = (over: Record<string, unknown>) =>
    ({
      lifecycle: 'dormant',
      frozen: null,
      run: { kind: 'none' },
      pending: [],
      creation: {},
      ...over,
    }) as unknown as WorkSnapshot
  const terminal = { kind: 'terminal', terminal: { run: 'run_1' } }
  it.each([
    ['nothing to do', {}, false],
    ['a Run is active', { run: { kind: 'active' } }, true],
    ['an input that starts a Run waits', { pending: ['inp_1'] }, true],
    [
      'its last Run failed and it waits for a person, the input back in the queue',
      { run: terminal, awaitingPerson: true, pending: ['inp_1'] },
      false,
    ],
    [
      'only an input that starts nothing waits',
      { pending: ['inp_1'], quietInputs: ['inp_1'] },
      false,
    ],
    [
      'only an input held back waits',
      { pending: ['inp_1'], deferredInputs: [{ input: 'inp_1' }] },
      false,
    ],
    ['it is frozen with an input waiting', { frozen: { reason: 'x' }, pending: ['inp_1'] }, false],
    ['it is still being made', { lifecycle: 'initializing' }, true],
  ])('%s', (_name, over, busy) => {
    expect(workFactsOf(work(over)).busy).toBe(busy)
  })
})

const chosen = (
  session: string,
  at: string | null,
  drb: string | null,
  working = false,
): SessionListItem => ({ ...item(session, at), selects: { drb, working } })

describe('the consumers port: the sessions not archived that selected a DRB now', () => {
  it('answers the sessions the directory says selected these DRBs over every page, each with when it went idle, null while it works; it asks none of them', async () => {
    const { port, listed, asked } = reads({
      pages: [
        page(
          [chosen('ses_1', '2026-11-30T10:00:00.000Z', DRB), chosen('ses_2', null, DRB, true)],
          '1',
        ),
        page([chosen('ses_3', '2026-11-30T11:00:00Z', OTHER_DRB)]),
      ],
      works: {},
    })
    expect(await sessionConsumers(port).using(TENANT, [DRB, OTHER_DRB])).toEqual({
      kind: 'read',
      value: [
        { ref: 'ses_1', drb: DRB, idleSince: '2026-11-30T10:00:00.000Z' },
        { ref: 'ses_2', drb: DRB, idleSince: null },
        { ref: 'ses_3', drb: OTHER_DRB, idleSince: '2026-11-30T11:00:00.000Z' },
      ],
    })
    const asks = { principal: SYSTEM, filter: { drbs: [DRB, OTHER_DRB] } }
    expect(listed).toEqual([asks, asks])
    expect(asked).toEqual([])
  })

  it('asks by its name only a session the directory does not know the selection of', async () => {
    const { port, asked } = reads({
      pages: [
        page([
          chosen('ses_1', '2026-11-30T10:00:00.000Z', null),
          chosen('ses_2', null, null),
          chosen('ses_3', null, null),
          chosen('ses_4', '2026-11-30T10:00:00.000Z', DRB),
        ]),
      ],
      works: { ses_1: selecting(DRB), ses_2: selecting(OTHER_DRB) },
    })
    const idleSince = '2026-11-30T10:00:00.000Z'
    expect(await sessionConsumers(port).using(TENANT, [DRB])).toEqual({
      kind: 'read',
      value: [
        { ref: 'ses_1', drb: DRB, idleSince },
        { ref: 'ses_4', drb: DRB, idleSince },
      ],
    })
    expect(asked).toEqual(['ses_1', 'ses_2', 'ses_3'])
  })

  it('answers which DRBs an archived session still selects', async () => {
    const { port, listed } = reads({
      pages: [page([chosen('ses_1', null, DRB), chosen('ses_2', null, DRB)])],
      works: {},
    })
    const kept = await sessionConsumers(port).kept(TENANT, 'any')
    expect(kept).toEqual({ kind: 'read', value: new Set([DRB]) })
    expect(listed).toEqual([{ principal: SYSTEM, filter: { drbs: 'any' } }])
  })

  it('answers unavailable when the directory, a page, or a session it has to ask cannot be read: unread is not none', async () => {
    const using = (world: World) => sessionConsumers(reads(world).port).using(TENANT, [DRB])
    expect(await using({ pages: 'refused', works: {} })).toEqual({
      kind: 'unavailable',
      reason: 'the session directory answered denied',
    })
    expect(await using({ pages: [page([], null, 'partial')], works: {} })).toEqual({
      kind: 'unavailable',
      reason: 'the session directory gave a partial list',
    })
    const unknown = [page([chosen('ses_1', null, null)])]
    expect(await using({ pages: unknown, works: { ses_1: 'away' } })).toEqual({
      kind: 'unavailable',
      reason: 'session ses_1 answered unavailable',
    })
    expect(await using({ pages: [page([chosen('ses_1', null, DRB)])], works: {} })).toEqual({
      kind: 'unavailable',
      reason: 'session ses_1 has no last activity time',
    })
    const absent = sessionConsumers({
      ...reads({ pages: [], works: {} }).port,
      directory: () => undefined,
    })
    const gone = { kind: 'unavailable', reason: 'the session directory is not there' }
    expect(await absent.using(TENANT, [DRB])).toEqual(gone)
    expect(await absent.kept(TENANT, [DRB])).toEqual(gone)
  })

  it('reads the DRB one session selected, null for a workspace or nothing', async () => {
    const { port } = reads({
      pages: [],
      works: { ses_1: selecting(DRB), ses_2: selecting(null) },
    })
    const consumers = sessionConsumers(port)
    expect(await consumers.selected(TENANT, 'ses_1')).toEqual({
      kind: 'read',
      value: { kind: 'drb', drb: DRB },
    })
    expect(await consumers.selected(TENANT, 'ses_2')).toEqual({
      kind: 'read',
      value: { kind: 'none', emptied: false },
    })
    expect(await consumers.selected(TENANT, 'ses_9')).toEqual({
      kind: 'unavailable',
      reason: 'there is no session ses_9',
    })
    expect(await consumers.stands(TENANT, 'ses_9')).toEqual({
      kind: 'read',
      value: { kind: 'absent' },
    })
  })
})

describe('the work of a session and the session at it now', () => {
  const lineOf = (standing: WorkStanding) =>
    sessionConsumers(reads({ pages: [], works: {}, standing }).port).lineOf(TENANT, 'ses_1')
  const line = 'ses_1' as SessionLineId
  const FIRST = 'ses_1' as SessionId

  it('names the work by its line and the session that goes on with it', async () => {
    const session = 'ses_2' as SessionId
    const at = { session, segments: [session], stands: 'quiet', work: {} as WorkSnapshot } as const
    expect(await lineOf({ kind: 'work', line, ...at })).toEqual({
      kind: 'read',
      value: { line: 'ses_1', head: 'ses_2' },
    })
  })

  it.each([
    [
      { kind: 'on-the-way', line, segments: [], from: FIRST, next: FIRST } as const,
      'the session that goes on from ses_1 is not created yet',
    ],
    [{ kind: 'unavailable' } as const, 'the work of session ses_1 cannot be read now'],
    [{ kind: 'none' } as const, 'session ses_1 is not there'],
  ])('is not known: %j', async (standing, reason) => {
    expect(await lineOf(standing)).toEqual({ kind: 'unavailable', reason })
  })
})

const BASIS = drbEvidence(DRB, 3)
const TO_DRB = { kind: 'drb', drb: DRB } as const
const ASKER = { tenant: TENANT, principal: 'the-asker' }

type Changed = Awaited<ReturnType<SessionManagement<unknown>['change']>>
type More = Readonly<{
  workspaces?: WorkspaceTargets
  /** Whether the session did the operation before. */
  done?: boolean | 'away'
  onDisk?: boolean
}>

/** The port with DRB's check, Session and the disk as doubles that keep what they were asked. */
function askingTo(
  check: DrbTargetCheck | 'throws',
  answer: Changed | 'throws' | 'absent',
  { workspaces, done = false, onDisk = true }: More = {},
) {
  const changes: unknown[] = []
  const checks: unknown[] = []
  const order: string[] = []
  const { port } = reads({ pages: [], works: {} })
  const side: SessionSidePorts = {
    principalOf: async () => ({ ok: 'the-session' }),
    readWork: () => undefined,
    management: () =>
      answer === 'absent'
        ? undefined
        : {
            async change(input) {
              changes.push(input)
              order.push('change')
              if (answer === 'throws') throw new Error('lost')
              return answer
            },
          },
    queryOperation: () => async () => {
      if (done === 'away') throw new Error('away')
      return succeed(done ? { kind: 'committed', receipt: {} } : { kind: 'unknown' }) as never
    },
    held: async () => undefined,
    async onDisk() {
      order.push('disk')
      return onDisk
    },
  }
  const consumers = sessionConsumers({
    ...port,
    session: sessionSide(side, () => undefined),
    targets: {
      async check(input) {
        checks.push(input)
        if (check === 'throws') throw new Error('away')
        return check
      },
    },
    workspaces: () => workspaces,
  })
  return { consumers, changes, checks, order }
}
const SHOP = { workspace: 'wsp_1', instance: 'wsi_1', name: 'shop', writable: true }
const AGENT = { kind: 'agent', principal: 'the-agent', consumer: 'ses_1' } as const
const PERSON = { kind: 'person', principal: 'the-person' } as const
const SELECTABLE: DrbTargetCheck = {
  kind: 'selectable',
  selected: { drb: DRB, basis: 'in-use@3' },
  attached: [SHOP],
  basis: BASIS,
  directory: '/drafts',
}
const ok = succeed({}) as never
const operationOf = (session: string, request: string) =>
  deriveSessionOperation({
    kind: 'selection-request',
    tenant: TENANT,
    session: session as SessionId,
    owner: '@omne-harness/drb',
    request,
  })

describe('the consumers port: what a session works at now, whole', () => {
  /** A session whose work was changed to this selection, read through the port. */
  const standing = async (
    value: object | null,
    more: Readonly<{
      archived?: boolean
      onDisk?: boolean
      issued?: 'denied' | 'unavailable'
    }> = {},
  ) => {
    const { archived = false, onDisk = true, issued } = more
    const attached = [{ workspace: 'w', instance: 'wsi_1', name: 'shop', writable: true }]
    const none = { workspace: null, workspaceAttachment: null }
    const work = {
      lifecycle: archived ? 'archived' : 'dormant',
      frozen: null,
      run: { kind: 'none' },
      pending: [],
      creation: none,
      ...(value === null
        ? {}
        : {
            changes: [
              { kind: 'workspace', value: null, workspaceAttachment: null, attached, ...value },
            ],
          }),
    } as unknown as WorkSnapshot
    const { port } = reads({ pages: [], works: {} })
    const side: SessionSidePorts = {
      principalOf: async () =>
        issued === undefined ? { ok: 'the-session' } : { failure: { kind: issued } },
      readWork: async () => succeed(work),
      management: () => undefined,
      queryOperation: () => undefined,
      held: async () => undefined,
      onDisk: async () => onDisk,
    }
    const consumers = sessionConsumers({ ...port, session: sessionSide(side, () => undefined) })
    return consumers.stands(TENANT, 'ses_1')
  }
  const works = (selected: object, archived = false) => ({
    kind: 'read',
    value: { kind: 'there', archived, busy: false, selected },
  })

  it.each([
    ['never selected any', null, false],
    ['opted out', {}, false],
    ['had it all taken away', { emptied: true }, true],
  ] as const)(
    'says of one that %s whether nothing is within its reach',
    async (_how, value, emptied) => {
      expect(await standing(value)).toEqual(works({ kind: 'none', emptied }))
    },
  )

  it('names the instance of one that selected a workspace itself, as a member would be written, with the name it was written down with', async () => {
    const value = testingWorkspace('wsp_00000000000000000000000001')
    const workspaceAttachment = { instance: 'wsi_1', basis: 'b' }
    expect(await standing({ value, workspaceAttachment })).toEqual(
      works({
        kind: 'resource',
        ref: {
          kind: 'workspace',
          identity: 'wsp_00000000000000000000000001',
          scope: { instance: 'wsi_1' },
        },
        name: 'shop',
      }),
    )
    const forged = { value: { text: 'forged' }, workspaceAttachment }
    expect(await standing(forged)).toMatchObject({ kind: 'unavailable' })
  })

  it('says of an archived one what it still selects, and tells one that is not there from one that cannot be read', async () => {
    const drb = { drb: { drb: DRB, basis: 'in-use@1' } }
    expect(await standing(drb, { archived: true })).toEqual(works({ kind: 'drb', drb: DRB }, true))
    expect(await standing(drb, { issued: 'denied' })).toEqual({
      kind: 'read',
      value: { kind: 'absent' },
    })
    expect(await standing(drb, { issued: 'unavailable' })).toMatchObject({ kind: 'unavailable' })
  })

  it('says nothing it could lose: what is not on disk yet is not told', async () => {
    const drb = { drb: { drb: DRB, basis: 'in-use@1' } }
    expect(await standing(drb, { onDisk: false })).toEqual({
      kind: 'unavailable',
      reason: 'what the session says is not on disk',
    })
  })
})

describe('the consumers port: asking a session to change its selection', () => {
  it('declares the DRB as the asker, under the operation of the request, after DRB says it can be selected', async () => {
    const w = askingTo(SELECTABLE, ok)
    expect(await w.consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'call-7')).toEqual({
      kind: 'done',
    })
    expect(w.checks).toEqual([{ principal: 'the-asker', tenant: fixtureTenant('a'), drb: DRB }])
    expect(w.changes).toEqual([
      {
        principal: 'the-asker',
        tenant: fixtureTenant('a'),
        session: 'ses_1',
        operation: operationOf('ses_1', 'call-7'),
        declaration: {
          kind: 'workspace',
          value: null,
          workspaceAttachment: null,
          drb: { drb: DRB, basis: 'in-use@3' },
          attached: [SHOP],
          by: { who: 'agent', session: 'this' },
          basis: BASIS,
        },
      },
    ])
    await w.consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'call-7')
    expect((w.changes[1] as { operation: unknown }).operation).toEqual(
      operationOf('ses_1', 'call-7'),
    )
  })

  it('declares all that was attached taken away to leave, without asking DRB', async () => {
    const w = askingTo('throws', ok)
    expect(await w.consumers.select(ASKER, PERSON, 'ses_1', { kind: 'emptied' }, 'call-8')).toEqual(
      {
        kind: 'done',
      },
    )
    expect(w.checks).toEqual([])
    expect((w.changes[0] as { declaration: unknown }).declaration).toEqual({
      kind: 'workspace',
      value: null,
      workspaceAttachment: null,
      emptied: true,
      attached: [],
      by: { who: 'person', session: 'this' },
      basis: {
        owner: '@omne-harness/drb',
        record: 'select/none',
        revision: '1',
        digest: '0'.repeat(64),
      },
    })
  })

  describe('to select one workspace by itself', () => {
    const TEXT = 'wsp_00000000000000000000000001'
    const INSTANCE = `wsi_${'1'.repeat(26)}`
    const member = (scope: object): ResourceRef => ({
      kind: 'workspace',
      identity: TEXT,
      scope: { instance: INSTANCE, ...scope },
    })
    const basis = { owner: 'workspace', record: 'w', revision: '1', digest: '0'.repeat(64) }
    const attachment = { instance: INSTANCE, basis: 'unpinned' }
    const attached = { ...SHOP, workspace: TEXT, instance: INSTANCE }
    const found = { kind: 'attachable', directory: '/shop', attachment, attached, basis } as const

    it('is possible for a whole instance to edit, and for nothing narrower or of another kind', async () => {
      const { consumers } = askingTo(SELECTABLE, ok)
      const asked = [
        member({}),
        member({ directory: 'docs' }),
        member({ readonly: true }),
        member({ keeps: true }),
        { kind: 'asset', identity: 'a' },
      ]
      const answers = await Promise.all(asked.map(ref => consumers.selectable(ASKER, ref)))
      expect(answers).toEqual(
        [true, false, false, false, false].map(value => ({ kind: 'read', value })),
      )
    })

    it('declares the workspace as its owner answers it, only over the selection that was seen', async () => {
      const w = askingTo('throws', ok, { workspaces: { check: async () => found } })
      const to = { kind: 'resource', ref: member({}) } as const
      const seen = { ...to, name: 'shop' }
      expect(await w.consumers.select(ASKER, PERSON, 'ses_1', to, 'call-9', seen)).toEqual({
        kind: 'done',
      })
      expect((w.changes[0] as { declaration: unknown }).declaration).toEqual({
        kind: 'workspace',
        value: testingWorkspace(TEXT),
        workspaceAttachment: attachment,
        attached: [attached],
        by: { who: 'person', session: 'this' },
        basis,
        seen: { kind: 'workspace', workspace: TEXT, instance: INSTANCE },
      })
      const narrow = { kind: 'resource', ref: member({ readonly: true }) } as const
      expect(await w.consumers.select(ASKER, PERSON, 'ses_1', narrow, 'call-10')).toEqual({
        kind: 'refused',
        reason: 'only a whole workspace that may be written can be selected by itself',
      })
      expect(w.changes).toHaveLength(1)
    })

    it('answers refused and unavailable as the workspace does', async () => {
      const to = { kind: 'resource', ref: member({}) } as const
      const gone = { check: async () => ({ kind: 'refused', reason: 'not-permitted' }) as const }
      expect(
        await askingTo(SELECTABLE, ok, { workspaces: gone }).consumers.select(
          ASKER,
          PERSON,
          'ses_1',
          to,
          'r',
        ),
      ).toEqual({ kind: 'refused', reason: 'not-permitted' })
      expect(
        await askingTo(SELECTABLE, ok).consumers.select(ASKER, PERSON, 'ses_1', to, 'r'),
      ).toEqual({
        kind: 'unavailable',
        reason: 'the workspace cannot tell now whether it can be used',
      })
    })
  })

  it('answers done only once it is on disk, and unknown when it does not get there', async () => {
    const w = askingTo(SELECTABLE, ok)
    await w.consumers.select(ASKER, PERSON, 'ses_1', TO_DRB, 'r')
    expect(w.order).toEqual(['change', 'disk'])
    const lost = askingTo(SELECTABLE, ok, { onDisk: false })
    expect(await lost.consumers.select(ASKER, PERSON, 'ses_1', TO_DRB, 'r')).toEqual({
      kind: 'unknown',
    })
  })

  it('knows what was done under the same request before, though the DRB is another revision or not in use since', async () => {
    const other = fail({ kind: 'conflict', operation: 'o' }) as never
    const gone: DrbTargetCheck = { kind: 'refused', reason: 'not-in-use' }
    const ask = async (check: DrbTargetCheck, answer: Changed, more: More) =>
      askingTo(check, answer, more).consumers.select(ASKER, PERSON, 'ses_1', TO_DRB, 'r')
    expect(await ask(SELECTABLE, other, { done: true })).toEqual({ kind: 'done' })
    expect(await ask(gone, ok, { done: true })).toEqual({ kind: 'done' })
    expect(await ask(SELECTABLE, other, { done: true, onDisk: false })).toEqual({ kind: 'unknown' })
    expect(await ask(SELECTABLE, other, { done: false })).toEqual({ kind: 'unknown' })
    expect(await ask(SELECTABLE, other, { done: 'away' })).toEqual({ kind: 'unknown' })
  })

  it('is done once under one request, whichever member of the DRB answers when it is asked again', async () => {
    const taken: string[] = []
    const { port } = reads({ pages: [], works: {} })
    let attached: readonly object[] = [SHOP]
    const side: SessionSidePorts = {
      principalOf: async () => ({ ok: 'the-session' }),
      readWork: () => undefined,
      management: () => ({
        async change(input) {
          const digest = commandDigest({ kind: 'change', input } as never)
          taken.push(digest)
          if (taken.length === 1) return fail({ kind: 'commit-unknown', operation: 'o' }) as never
          return digest === taken[0] ? ok : (fail({ kind: 'conflict', operation: 'o' }) as never)
        },
      }),
      queryOperation: () => async () => succeed({ kind: 'committed', receipt: {} }) as never,
      held: async () => undefined,
      onDisk: async () => true,
    }
    const consumers = sessionConsumers({
      ...port,
      session: sessionSide(side, () => undefined),
      targets: { check: async () => ({ ...SELECTABLE, attached }) as never },
    })
    const ask = async () => (await consumers.select(ASKER, PERSON, 'ses_1', TO_DRB, 'r')).kind
    const answers = [await ask(), await ask()]
    attached = [{ ...SHOP, unread: true }]
    answers.push(await ask())
    expect([answers, new Set(taken).size]).toEqual([['unknown', 'done', 'done'], 1])
  })

  it('is asked as the session itself, in the name of who asked first, when nobody waits for it any more', async () => {
    const w = askingTo(SELECTABLE, ok)
    const nobody = { tenant: TENANT, principal: null }
    expect(await w.consumers.select(nobody, PERSON, 'ses_1', TO_DRB, 'r')).toEqual({ kind: 'done' })
    expect(w.checks).toMatchObject([{ principal: 'the-session' }])
    expect(w.changes).toMatchObject([
      { principal: 'the-session', declaration: { by: { who: 'person', session: 'this' } } },
    ])
  })

  it('answers changed when the session selects something else since', async () => {
    const since = fail({ kind: 'changed' }) as never
    const seen = { kind: 'none', emptied: false } as const
    const w = askingTo(SELECTABLE, since)
    expect(await w.consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r', seen)).toEqual({
      kind: 'changed',
    })
    expect((w.changes[0] as { declaration: unknown }).declaration).toMatchObject({ seen })
  })

  it('answers refused, unavailable and unknown each in its place', async () => {
    const refusedByDrb = askingTo({ kind: 'refused', reason: 'not-in-use' }, ok)
    expect(await refusedByDrb.consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r')).toEqual({
      kind: 'refused',
      reason: 'not-in-use',
    })
    expect(refusedByDrb.changes).toEqual([])
    const denied = askingTo(SELECTABLE, fail({ kind: 'denied', action: 'change' }) as never)
    expect(await denied.consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r')).toEqual({
      kind: 'refused',
      reason: 'the session answered denied',
    })
    expect(
      await askingTo('throws', ok).consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r'),
    ).toEqual({
      kind: 'unavailable',
      reason: 'DRB cannot tell now whether it can be selected',
    })
    expect(
      await askingTo(SELECTABLE, 'absent').consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r'),
    ).toEqual({
      kind: 'unavailable',
      reason: 'the Session service is not there',
    })
    const away = fail({ kind: 'unavailable', owner: 'session', diagnostic: 'x' }) as never
    expect(
      await askingTo(SELECTABLE, away).consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r'),
    ).toEqual({
      kind: 'unavailable',
      reason: 'the session answered unavailable',
    })
    expect(
      await askingTo(SELECTABLE, 'throws').consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r'),
    ).toEqual({
      kind: 'unknown',
    })
    const lost = fail({ kind: 'commit-unknown', operation: 'o' }) as never
    expect(
      await askingTo(SELECTABLE, lost).consumers.select(ASKER, AGENT, 'ses_1', TO_DRB, 'r'),
    ).toEqual({
      kind: 'unknown',
    })
  })
})
