import { describe, expect, it } from 'vitest'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleControlSchema,
  ScheduleViewSchema,
  type ScheduleQueries,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import {
  archiveAwaitingContribution,
  archiveAwaitingItems,
} from '../../../src/rows/schedule-notification/archive-standing.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const encoded = (codec: { encode(value: never): unknown }, value: unknown) => {
  const text = codec.encode(value as never) as { ok: boolean; value: string }
  if (!text.ok) throw new Error('fixture')
  return text.value
}
const TENANT = encoded(tenantCodec, A)
const ACCOUNT = encoded(accountCodec, A.account)
const AT = '2026-12-01T09:00:00.000Z'
const TARGET = 'drb_1:成品库.keep:daily.md'
const AGENT = {
  kind: 'agent',
  actorRef: 'agent-1',
  originatingSessionRef: 'ses-1',
  originatingCallRef: 'call-0',
}
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

type Over = Readonly<{
  n: number
  control?: string
  author?: unknown
  target?: string | null
  confirmed?: string | null
  accepted?: number
  label?: string
}>
/** A schedule of agent work as its owner reads it. */
function viewOf(over: Over): ScheduleView {
  const target = over.target === undefined ? TARGET : over.target
  return ScheduleViewSchema.parse({
    scheduleId: id(over.n),
    owner: { kind: 'tenant', tenantId: TENANT, ownerId: ACCOUNT },
    author: over.author ?? AGENT,
    createdBy: 'agent-1',
    createdAt: AT,
    definition: {
      label: over.label ?? `每日回信 ${String(over.n)}`,
      recurrence: {
        kind: 'cron',
        expression: '0 9 * * *',
        begin: '2026-12-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose: {
        kind: 'execution',
        work: {
          kind: 'agent',
          instruction: { purpose: '整理回信' },
          session: { mode: 'existing', sessionRef: 'ses-1' },
          materials: [],
          returnTo: null,
          resultPolicy: {
            audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
            publication: { kind: 'provider', providerRef: 'session' },
            resultSeriesId: null,
            attention: 'silent',
            archive:
              target === null
                ? { kind: 'none' }
                : { kind: 'provider', providerRef: 'drb', targetRef: target },
          },
        },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'skip',
        misfire: null,
      },
    },
    revision: 1,
    definitionRevision: 1,
    stateRevision: 1,
    timeRuleRevision: 1,
    control: over.control ?? 'active',
    standing: {
      kind: 'ready',
      generation: 1,
      reasons: [],
      authorityEvidence: [],
      since: AT,
      observedAt: AT,
    },
    nextOccurrence: null,
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
    archiveConfirmation:
      over.confirmed === undefined || over.confirmed === null
        ? null
        : { by: ACCOUNT, at: AT, targetRef: over.confirmed },
    eligibleConsumed: 0,
    acceptedJobCount: over.accepted ?? 0,
    observedAt: '2026-12-09T09:00:00.000Z',
  })
}

const top = async (session: string) => `${session}/top`
const contributionOf = (queries: () => ScheduleQueries | undefined) =>
  archiveAwaitingContribution(queries, async (_tenant, session) => session)
const itemsOf = (views: readonly ScheduleView[]) => archiveAwaitingItems(views, top)
const subjects = async (views: readonly ScheduleView[]) =>
  (await itemsOf(views)).map(item => item.subject)

describe('the standing item 归档等确认', () => {
  it('is one per schedule an agent made whose archive waits: its title, where it leads, the conversation of the work and since when', async () => {
    expect(await itemsOf([viewOf({ n: 1 })])).toEqual([
      {
        id: `schedule.jobs/${id(1)}/archive.awaiting`,
        source: 'schedule.jobs',
        type: 'archive.awaiting',
        subject: id(1),
        place: 'ses-1/top',
        title: '「每日回信 1」每期的成果要归档，等你确认一次',
        locator: { kind: 'schedule', ref: id(1) },
        since: AT,
      },
    ])
  })

  it('is there for a draft, one in effect and a paused one, and for one used up that accepted Jobs; never for one stopped, replaced, discarded, or used up with no Job', async () => {
    const controls = ScheduleControlSchema.options
    const views = controls.flatMap((control, at) => [
      viewOf({ n: at * 2 + 1, control }),
      viewOf({ n: at * 2 + 2, control, accepted: 3 }),
    ])
    const listed = new Set(await subjects(views))
    expect(
      controls.map((control, at) => [
        control,
        listed.has(id(at * 2 + 1)),
        listed.has(id(at * 2 + 2)),
      ]),
    ).toEqual([
      ['draft', true, true],
      ['active', true, true],
      ['paused', true, true],
      ['stopped', false, false],
      ['exhausted', false, true],
      ['discarded', false, false],
      ['superseded', false, false],
    ])
  })

  it('is not there once the owner confirmed that target, nor where no archive waits for the owner; a confirmation of another target does not count', async () => {
    expect(
      await subjects([
        viewOf({ n: 1, confirmed: TARGET }),
        viewOf({ n: 2, confirmed: 'drb_1:成品库.keep:other.md' }),
        viewOf({ n: 3, target: null }),
        viewOf({ n: 4, author: { kind: 'human', actorRef: ACCOUNT } }),
        viewOf({ n: 5, author: { kind: 'system', principalRef: 'sys' } }),
      ]),
    ).toEqual([id(2)])
  })

  it('cuts a title too long for an item, ending it in an ellipsis', async () => {
    const [item] = await itemsOf([viewOf({ n: 1, label: '长'.repeat(200) })])
    expect([[...(item?.title ?? '')].length, item?.title.endsWith('…')]).toEqual([200, true])
  })
})

describe('the block the standing items are read from', () => {
  type Asked = Parameters<ScheduleQueries['list']>
  function world(pages: readonly (readonly ScheduleView[] | 'error' | 'throws')[]) {
    const asked: Asked[] = []
    const queries = {
      list: async (...args: Asked) => {
        asked.push(args)
        const page = pages[asked.length - 1]
        if (page === undefined || page === 'throws') throw new Error('list failed')
        if (page === 'error') return { kind: 'error', error: { code: 'unavailable' } }
        const nextCursor = asked.length < pages.length ? `cursor-${String(asked.length)}` : null
        return { kind: 'ok', value: { items: page, nextCursor } }
      },
    } as unknown as ScheduleQueries
    const [block] = contributionOf(() => queries).blocks ?? []
    const read = (tenant: unknown = A) => block!.supply({ tenant } as never)
    return { asked, read }
  }

  it('reads every schedule of work of the tenant as its owner, page after page, and gives the items', async () => {
    const w = world([[viewOf({ n: 1 })], [viewOf({ n: 2, confirmed: TARGET }), viewOf({ n: 3 })]])
    const supplied = await w.read()
    expect(supplied).toMatchObject({ kind: 'value' })
    expect((supplied as { value: { subject: string }[] }).value.map(item => item.subject)).toEqual([
      id(1),
      id(3),
    ])
    expect(w.asked.map(([context, input]) => [context.owner, context.actor, input])).toEqual(
      [null, 'cursor-1'].map(cursor => [
        { kind: 'tenant', tenantId: TENANT, ownerId: ACCOUNT },
        { kind: 'human', actorRef: ACCOUNT },
        {
          agentRef: null,
          control: null,
          standing: null,
          createdBy: null,
          targetDeviceRef: null,
          calendarId: null,
          purpose: 'execution',
          cursor,
          limit: 200,
        },
      ]),
    )
  })

  it('is not known, never an empty list, while the schedules cannot be read: no service, a refusal, a throw, a later page that fails', async () => {
    const none = contributionOf(() => undefined).blocks?.[0]
    expect([
      await none!.supply({ tenant: A } as never),
      await world(['error']).read(),
      await world(['throws']).read(),
      await world([[viewOf({ n: 1 })], 'error']).read(),
    ]).toEqual([{ kind: 'unknown' }, { kind: 'unknown' }, { kind: 'unknown' }, { kind: 'unknown' }])
  })

  it('binds the block to the need of Notification under its own key', () => {
    const contribution = contributionOf(() => undefined)
    expect([
      contribution.blocks?.map(block => block.declaration.key),
      contribution.needs?.length,
    ]).toEqual([['schedule.archive-awaiting'], 1])
  })
})
