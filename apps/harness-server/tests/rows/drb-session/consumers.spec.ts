import { describe, expect, it } from 'vitest'
import type { DrbId } from '@omne-harness/drb-contract'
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
import type { DrbTargetCheck } from '@omne-harness/session-access'
import { deriveSessionOperation, type SessionManagement } from '@omne-harness/session-contract'
import { testingWorkspace } from '@omne-harness/session-contract/testing'
import {
  sessionConsumers,
  workFactsOf,
  type ConsumerReads,
  type WorkFacts,
} from '../../../src/rows/drb-session/consumers.ts'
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

const selecting = (drb: string | null, busy = false): WorkFacts => ({
  selection:
    drb === null ? { kind: 'none', why: 'never' } : { kind: 'drb', drb, basis: 'in-use@1' },
  archived: false,
  busy,
})

type World = Readonly<{
  pages: readonly SessionListPage[] | 'refused'
  works: Readonly<Record<string, WorkFacts | 'denied'>>
  standing?: WorkStanding
}>

function reads(world: World) {
  const listed: unknown[] = []
  const directory = {
    async list(input: { principal: unknown; after: string | null }) {
      listed.push(input.principal)
      if (world.pages === 'refused') return fail({ kind: 'denied' })
      const page = world.pages[input.after === null ? 0 : Number(input.after)]
      return succeed(page!)
    },
  } as unknown as SessionDirectory<unknown>
  const port: ConsumerReads = {
    system: SYSTEM,
    directory: () => directory,
    async readWork(_tenant, session) {
      const work = world.works[session]
      if (work === undefined || work === 'denied') return fail({ kind: 'denied' })
      return succeed(work)
    },
    lines: { standing: async () => world.standing ?? { kind: 'none' } },
    targets: { check: async () => ({ kind: 'unavailable' }) },
    management: () => undefined,
  }
  return { port, listed }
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

describe('the consumers port: the sessions not archived that selected a DRB now', () => {
  it('answers the sessions that selected this DRB over every page, each with when it went idle, null while busy', async () => {
    const { port, listed } = reads({
      pages: [
        page([item('ses_1', '2026-11-30T10:00:00.000Z'), item('ses_2', null)], '1'),
        page([item('ses_3', '2026-11-30T11:00:00Z'), item('ses_4', null)]),
      ],
      works: {
        ses_1: selecting(DRB),
        ses_2: selecting(DRB, true),
        ses_3: selecting(DRB),
        ses_4: selecting(OTHER_DRB),
      },
    })
    expect(await sessionConsumers(port).using(TENANT, [DRB])).toEqual({
      kind: 'read',
      value: [
        { ref: 'ses_1', idleSince: '2026-11-30T10:00:00.000Z' },
        { ref: 'ses_2', idleSince: null },
        { ref: 'ses_3', idleSince: '2026-11-30T11:00:00.000Z' },
      ],
    })
    expect(listed).toEqual([SYSTEM, SYSTEM])
  })

  it('answers none when no session selected it, a workspace or nothing included', async () => {
    const { port } = reads({
      pages: [page([item('ses_1', null), item('ses_2', null)])],
      works: { ses_1: selecting(null), ses_2: selecting(OTHER_DRB) },
    })
    expect(await sessionConsumers(port).using(TENANT, [DRB])).toEqual({ kind: 'read', value: [] })
  })

  it('answers unavailable when the directory, a page, or one session cannot be read: unread is not none', async () => {
    const consumers = (world: World) => sessionConsumers(reads(world).port)
    expect(await consumers({ pages: 'refused', works: {} }).using(TENANT, [DRB])).toEqual({
      kind: 'unavailable',
      reason: 'the session directory answered denied',
    })
    expect(
      await consumers({ pages: [page([], null, 'partial')], works: {} }).using(TENANT, [DRB]),
    ).toEqual({ kind: 'unavailable', reason: 'the session directory gave a partial list' })
    expect(
      await consumers({ pages: [page([item('ses_1', null)])], works: { ses_1: 'denied' } }).using(
        TENANT,
        [DRB],
      ),
    ).toEqual({ kind: 'unavailable', reason: 'session ses_1 answered denied' })
    expect(
      await consumers({
        pages: [page([item('ses_1', null)])],
        works: { ses_1: selecting(DRB) },
      }).using(TENANT, [DRB]),
    ).toEqual({ kind: 'unavailable', reason: 'session ses_1 has no last activity time' })
    const absent = sessionConsumers({
      ...reads({ pages: [], works: {} }).port,
      directory: () => undefined,
    })
    expect(await absent.using(TENANT, [DRB])).toEqual({
      kind: 'unavailable',
      reason: 'the session directory is not there',
    })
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
      reason: 'session ses_9 answered denied',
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
const ASKER = { tenant: TENANT, principal: 'the-asker' }

/** The port with DRB's check and Session's management as doubles that keep what they were asked. */
function askingTo(
  check: DrbTargetCheck | 'throws',
  answer: Awaited<ReturnType<SessionManagement<unknown>['change']>> | 'throws' | 'absent',
) {
  const changes: unknown[] = []
  const checks: unknown[] = []
  const { port } = reads({ pages: [], works: {} })
  const consumers = sessionConsumers({
    ...port,
    targets: {
      async check(input) {
        checks.push(input)
        if (check === 'throws') throw new Error('away')
        return check
      },
    },
    management: () =>
      answer === 'absent'
        ? undefined
        : {
            async change(input) {
              changes.push(input)
              if (answer === 'throws') throw new Error('lost')
              return answer
            },
          },
  })
  return { consumers, changes, checks }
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
  const standing = async (selection: WorkFacts['selection']) => {
    const { port } = reads({
      pages: [],
      works: { ses_1: { selection, archived: false, busy: false } },
    })
    return sessionConsumers(port).selected(TENANT, 'ses_1')
  }

  it.each([
    ['never', false],
    ['opted-out', false],
    ['emptied', true],
  ] as const)(
    'says of one that selects nothing (%s) whether all it had was taken away: %s',
    async (why, emptied) => {
      expect(await standing({ kind: 'none', why })).toEqual({
        kind: 'read',
        value: { kind: 'none', emptied },
      })
    },
  )

  it('names the instance of one that selected a workspace itself', async () => {
    const workspace = testingWorkspace('wsp_00000000000000000000000001')
    const attachment = { instance: 'wsi_1', basis: 'b' }
    expect(await standing({ kind: 'workspace', workspace, attachment })).toEqual({
      kind: 'read',
      value: {
        kind: 'workspace',
        workspace: 'wsp_00000000000000000000000001',
        instance: 'wsi_1',
      },
    })
    const forged = { kind: 'workspace', workspace: { text: 'forged' }, attachment } as never
    expect(await standing(forged)).toMatchObject({ kind: 'unavailable' })
  })
})

describe('the consumers port: asking a session to change its selection', () => {
  it('declares the DRB as the asker, under the operation of the request, after DRB says it can be selected', async () => {
    const w = askingTo(SELECTABLE, ok)
    expect(await w.consumers.select(ASKER, AGENT, 'ses_1', DRB, 'call-7')).toEqual({ kind: 'done' })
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
    await w.consumers.select(ASKER, AGENT, 'ses_1', DRB, 'call-7')
    expect((w.changes[1] as { operation: unknown }).operation).toEqual(
      operationOf('ses_1', 'call-7'),
    )
  })

  it('declares all that was attached taken away to leave, without asking DRB', async () => {
    const w = askingTo('throws', ok)
    expect(await w.consumers.select(ASKER, PERSON, 'ses_1', null, 'call-8')).toEqual({
      kind: 'done',
    })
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

  it('answers refused, unavailable and unknown each in its place', async () => {
    const refusedByDrb = askingTo({ kind: 'refused', reason: 'not-in-use' }, ok)
    expect(await refusedByDrb.consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r')).toEqual({
      kind: 'refused',
      reason: 'not-in-use',
    })
    expect(refusedByDrb.changes).toEqual([])
    const denied = askingTo(SELECTABLE, fail({ kind: 'denied', action: 'change' }) as never)
    expect(await denied.consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r')).toEqual({
      kind: 'refused',
      reason: 'the session answered denied',
    })
    expect(await askingTo('throws', ok).consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r')).toEqual({
      kind: 'unavailable',
      reason: 'DRB cannot tell now whether it can be selected',
    })
    expect(
      await askingTo(SELECTABLE, 'absent').consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r'),
    ).toEqual({
      kind: 'unavailable',
      reason: 'the Session service is not there',
    })
    const away = fail({ kind: 'unavailable', owner: 'session', diagnostic: 'x' }) as never
    expect(
      await askingTo(SELECTABLE, away).consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r'),
    ).toEqual({
      kind: 'unavailable',
      reason: 'the session answered unavailable',
    })
    expect(
      await askingTo(SELECTABLE, 'throws').consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r'),
    ).toEqual({
      kind: 'unknown',
    })
    const lost = fail({ kind: 'commit-unknown', operation: 'o' }) as never
    expect(
      await askingTo(SELECTABLE, lost).consumers.select(ASKER, AGENT, 'ses_1', DRB, 'r'),
    ).toEqual({
      kind: 'unknown',
    })
  })
})
