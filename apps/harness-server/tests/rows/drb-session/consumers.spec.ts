import { describe, expect, it } from 'vitest'
import type { DrbId } from '@omne-harness/drb-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  SessionDirectory,
  SessionId,
  SessionListItem,
  SessionListPage,
} from '@omne-harness/session-contract'
import {
  sessionConsumers,
  type ConsumerReads,
  type WorkFacts,
} from '../../../src/rows/drb-session/consumers.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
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
  selection: drb === null ? null : { kind: 'drb', drb, basis: 'in-use@1' },
  busy,
})

type World = Readonly<{
  pages: readonly SessionListPage[] | 'refused'
  works: Readonly<Record<string, WorkFacts | 'denied'>>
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
  }
  return { port, listed }
}

const page = (
  items: readonly SessionListItem[],
  next: string | null = null,
  completeness: SessionListPage['completeness'] = 'complete',
): SessionListPage => ({ items, next, completeness })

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

  it('reads the DRB one session selected, null for a workspace or nothing; selecting through DRB is not adapted', async () => {
    const { port } = reads({
      pages: [],
      works: { ses_1: selecting(DRB), ses_2: selecting(null) },
    })
    const consumers = sessionConsumers(port)
    expect(await consumers.selected(TENANT, 'ses_1')).toEqual({ kind: 'read', value: DRB })
    expect(await consumers.selected(TENANT, 'ses_2')).toEqual({ kind: 'read', value: null })
    expect(await consumers.selected(TENANT, 'ses_9')).toEqual({
      kind: 'unavailable',
      reason: 'session ses_9 answered denied',
    })
    expect(await consumers.select({ tenant: TENANT, principal: 'p' }, 'ses_1', DRB)).toEqual({
      kind: 'unavailable',
      reason: 'this release selects a DRB for a session through the session only',
    })
  })
})
