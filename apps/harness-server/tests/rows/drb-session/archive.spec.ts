import { describe, expect, it } from 'vitest'
import type { Calling, Done, DrbServices, Outcome } from '@omne-harness/drb-contract'
import { refusal } from '@omne-harness/drb-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ScheduleAuthorSchema,
  ScheduleIdSchema,
  ScheduleInstantSchema,
  ScheduleJobIdSchema,
  ScheduleOwnerSchema,
  ScheduleViewSchema,
  type ScheduleDelivery,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import {
  archiveKeyOf,
  archiveTargetOf,
  drbArchiveCarrier,
  periodOf,
  type ArchiveAuthor,
  type ArchiveContent,
} from '../../../src/rows/drb-session/archive.ts'
import { archiveAuthorOf } from '../../../src/rows/drb-session/archive-author.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const TENANT_TEXT = (() => {
  const encoded = tenantCodec.encode(A)
  if (!encoded.ok) throw new Error('fixture tenant')
  return encoded.value
})()
const DRB = 'drb_00000001'
const TARGET = `${DRB}:成品库.write:daily.md`
const DUE = '2026-12-01T09:00:00.000Z'
const TEXT = 'the formal result'
const JOB = ScheduleJobIdSchema.parse('00000000-0000-4000-8000-000000000001')
const IDENTITY = `series-1:${DUE}`
const OWNER = { kind: 'tenant', tenantId: TENANT_TEXT, ownerId: 'owner-1' }

function deliveryOf(
  over: Readonly<{
    author?: unknown
    owner?: unknown
    target?: string | null
    outcome?: ScheduleDelivery['outcome']
  }> = {},
): ScheduleDelivery {
  return {
    owner: ScheduleOwnerSchema.parse(over.owner ?? OWNER),
    author:
      over.author === null
        ? null
        : ScheduleAuthorSchema.parse(over.author ?? { kind: 'human', actorRef: 'person-1' }),
    jobId: JOB,
    scheduleId: null,
    label: 'replies',
    item: 'archive',
    carrier: { kind: 'archive', ref: 'drb' },
    target: over.target === undefined ? TARGET : over.target,
    operationKey: 'op-1',
    outcome: over.outcome ?? 'succeeded',
    asked: null,
    reason: null,
    executionRef: 'ses-9',
    result: { ref: IDENTITY, seriesId: 'series-1', scheduledAt: ScheduleInstantSchema.parse(DUE) },
    content: { kind: 'job', jobId: JOB, executionRef: 'ses-9' },
    at: ScheduleInstantSchema.parse(DUE),
  }
}
const resultAt = (scheduledAt: string | null, ref = IDENTITY): ScheduleDelivery['result'] => ({
  ref,
  seriesId: null,
  scheduledAt: scheduledAt === null ? null : ScheduleInstantSchema.parse(scheduledAt),
})

describe('the target of an archive into a DRB', () => {
  it('reads <drb>:<member>.<operation>:<file name>, and says what is wrong with any other', () => {
    expect([
      archiveTargetOf(TARGET),
      archiveTargetOf(`${DRB}:outer/inner.write:a:b.md`),
      archiveTargetOf(`${DRB}:成品库.write`),
      archiveTargetOf(`drb-x:成品库.write:a.md`),
      archiveTargetOf(`${DRB}::a.md`),
      archiveTargetOf(`${DRB}:成品库.write:`),
      archiveTargetOf('daily.md'),
    ]).toEqual([
      { drb: DRB, operation: '成品库.write', name: 'daily.md' },
      { drb: DRB, operation: 'outer/inner.write:a', name: 'b.md' },
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not ${DRB}:成品库.write`,
      'an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not drb-x:成品库.write:a.md',
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not ${DRB}::a.md`,
      `an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not ${DRB}:成品库.write:`,
      'an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not daily.md',
    ])
  })

  it('keeps each period under the name of the target, at the time it was due; a Job of no slot at the time its result was delivered', () => {
    const noSlot = { ...deliveryOf(), result: resultAt(null, JOB) }
    const later = { ...noSlot, at: ScheduleInstantSchema.parse('2026-12-02T09:00:00.000Z') }
    expect([
      periodOf('daily.md', TEXT, deliveryOf()),
      periodOf('reports/daily.tar.gz', TEXT, noSlot),
      periodOf('daily.md', 'other', later),
    ]).toEqual([
      { name: 'daily.md', text: TEXT, at: DUE },
      { name: 'reports/daily.tar.gz', text: TEXT, at: DUE },
      { name: 'daily.md', text: 'other', at: '2026-12-02T09:00:00.000Z' },
    ])
  })

  it('asks the same keys for the same result into the same target, and other keys otherwise', () => {
    const identities = Array.from({ length: 50 }, (_, n) => `series-1@2026-12-${String(n)}`)
    const keys = new Set(identities.map(identity => archiveKeyOf(identity, TARGET, 0)))
    console.info(`distinct identities: ${String(new Set(identities).size)}`)
    expect([
      keys.size,
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, TARGET, 0),
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, TARGET, 1),
      archiveKeyOf(identities[0]!, TARGET, 0) === archiveKeyOf(identities[0]!, `${TARGET}x`, 0),
    ]).toEqual([50, true, false, false])
  })
})

type Doing = Parameters<DrbServices['operate']['do']>
const calling: Calling = async () => ({ kind: 'unknown', call: null })
const READY: ArchiveAuthor = {
  kind: 'ready',
  asker: { tenant: 'tenant' as never, principal: 'p' },
  by: { kind: 'person', principal: 'person-1' },
  calling,
}
const READ: ArchiveContent = { kind: 'read', text: TEXT }

/** A carrier over an operate that answers each `do` in turn, and what it was asked. */
function carrierOver(
  answers: readonly (Outcome<Done> | 'throws')[],
  author: ArchiveAuthor = READY,
  content: ArchiveContent = READ,
) {
  const asked: Doing[] = []
  const authored: unknown[] = []
  const queue = [...answers]
  const operate = {
    async do(...args: Doing): Promise<Outcome<Done>> {
      asked.push(args)
      const next = queue.shift()
      if (next === undefined || next === 'throws') throw new Error('operate failed')
      return next
    },
  } as DrbServices['operate']
  const carrier = drbArchiveCarrier({
    operate: () => operate,
    authorOf: async (delivery, target) => {
      authored.push([delivery.owner, delivery.author, target])
      return author
    },
    contentOf: async () => content,
  })
  return { carrier, asked, authored }
}

const made = (call: string | null, result: unknown, recalled = false): Outcome<Done> => ({
  kind: 'done',
  value: { call, result: result as never, recalled },
})
const notMade: Outcome<Done> = {
  kind: 'refused',
  refusal: refusal('not-made', 'the call of this request was not made', 'use a new key'),
}
const TARGETED = { drb: DRB, operation: '成品库.write', name: 'daily.md' }

describe('the archive carrier of DRB', () => {
  it('does the operation of the member as the author, with the name, the formal result, the time the period was due and the first key', async () => {
    const { carrier, asked, authored } = carrierOver([made('call-1', { text: 'written' })])
    expect(await carrier.hand(deliveryOf())).toEqual({ kind: 'taken', ref: 'call-1' })
    expect([authored, asked]).toEqual([
      [[OWNER, { kind: 'human', actorRef: 'person-1' }, TARGETED]],
      [
        [
          READY.kind === 'ready' ? READY.asker : null,
          { kind: 'person', principal: 'person-1' },
          {
            drb: DRB,
            operation: '成品库.write',
            input: { name: 'daily.md', text: TEXT, at: DUE },
            request: archiveKeyOf(IDENTITY, TARGET, 0),
          },
          calling,
        ],
      ],
    ])
  })

  it('takes the next key only when DRB says the call of a key was not made', async () => {
    const { carrier, asked } = carrierOver([notMade, notMade, made('call-3', { text: 'ok' })])
    expect(await carrier.hand(deliveryOf())).toEqual({ kind: 'taken', ref: 'call-3' })
    expect(asked.map(each => each[2].request)).toEqual(
      [0, 1, 2].map(n => archiveKeyOf(IDENTITY, TARGET, n)),
    )
    const never = carrierOver(Array.from({ length: 8 }, () => notMade))
    expect([await never.carrier.hand(deliveryOf()), never.asked.length]).toEqual([
      { kind: 'unavailable' },
      8,
    ])
  })

  it('answers what DRB answered in the words of a delivery, handed and asked after', async () => {
    const released: Outcome<Done> = {
      kind: 'refused',
      refusal: refusal('released', 'this DRB was released', 'none'),
    }
    const outcomes = [
      released,
      { kind: 'basis-unavailable', reason: 'the DRB storage cannot be read now' },
      { kind: 'unknown' },
      'throws',
      made('call-1', { failed: 'failed', effect: 'none' }),
      made(null, { text: 'x' }),
      made('call-1', { state: 'settled', terminal: { kind: 'completed' } }, true),
      made('call-1', { state: 'settled', terminal: { kind: 'failed' } }, true),
      made('call-1', { state: 'running' }, true),
    ] as const
    const hands = []
    const queries = []
    for (const outcome of outcomes) {
      hands.push(await carrierOver([outcome]).carrier.hand(deliveryOf()))
      queries.push(await carrierOver([outcome]).carrier.query(deliveryOf()))
    }
    expect([hands, queries]).toEqual([
      [
        { kind: 'refused', reason: 'released: this DRB was released' },
        { kind: 'unavailable' },
        { kind: 'unknown' },
        { kind: 'unknown' },
        { kind: 'refused', reason: 'the operation failed: failed' },
        { kind: 'unknown' },
        { kind: 'taken', ref: 'call-1' },
        { kind: 'refused', reason: 'the operation ended failed' },
        { kind: 'unknown' },
      ],
      [
        { kind: 'absent' },
        { kind: 'unknown' },
        { kind: 'unknown' },
        { kind: 'unknown' },
        { kind: 'absent' },
        { kind: 'unknown' },
        { kind: 'taken', ref: 'call-1' },
        { kind: 'absent' },
        { kind: 'unknown' },
      ],
    ])
  })

  it('does nothing for a Job that did not succeed, one of no author, a target it cannot read, without DRB, an author who cannot act, or a result it cannot read', async () => {
    const quiet = carrierOver([])
    const blocked = carrierOver([], { kind: 'blocked', reason: 'the session is archived' })
    const unread = carrierOver([], READY, { kind: 'unavailable', reason: 'no account' })
    const absent = drbArchiveCarrier({
      operate: () => undefined,
      authorOf: async () => READY,
      contentOf: async () => READ,
    })
    expect([
      await quiet.carrier.hand(deliveryOf({ outcome: 'failed' })),
      await quiet.carrier.hand(deliveryOf({ author: null })),
      await quiet.carrier.hand(deliveryOf({ target: 'daily.md' })),
      await quiet.carrier.hand(deliveryOf({ target: null })),
      await absent.hand(deliveryOf()),
      await blocked.carrier.hand(deliveryOf()),
      await unread.carrier.hand(deliveryOf()),
      quiet.authored.length + quiet.asked.length + blocked.asked.length + unread.asked.length,
    ]).toEqual([
      { kind: 'refused', reason: 'the Job failed: it has no result to archive' },
      { kind: 'refused', reason: 'a Job of no schedule has no author to archive as' },
      {
        kind: 'refused',
        reason:
          'an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not daily.md',
      },
      {
        kind: 'refused',
        reason:
          'an archive into a DRB is written <drb>:<member>.<operation>:<file name> (the operation takes name, text and at, as keep of a workspace member does), not ',
      },
      { kind: 'unavailable' },
      { kind: 'refused', reason: 'the session is archived' },
      { kind: 'unavailable' },
      0,
    ])
  })
})

describe('as whom an archive is done', () => {
  const drbTenant = drbTenantOf(A)
  const SCHEDULE = ScheduleIdSchema.parse('00000000-0000-4000-8000-0000000000aa')
  const AGENT = {
    kind: 'agent',
    actorRef: 'agent-1',
    originatingSessionRef: 'ses-1',
    originatingCallRef: 'call-0',
  }
  const owner = ScheduleOwnerSchema.parse(OWNER)
  const target = { ...TARGETED, drb: DRB as never }
  /** The schedule an agent made, as it stands with this confirmation. */
  const viewOf = (archiveConfirmation: unknown): ScheduleView =>
    ScheduleViewSchema.parse({
      scheduleId: SCHEDULE,
      owner,
      author: AGENT,
      createdBy: 'agent-1',
      createdAt: DUE,
      definition: {
        label: 'replies',
        recurrence: { kind: 'once', localAt: '2026-12-05T09:00:00' },
        limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
        binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
        calendarOverlay: null,
        purpose: {
          kind: 'reminder',
          content: { title: null, body: 'x' },
          admissionPolicy: 'reminder-window-v1',
          overlap: 'parallel',
        },
      },
      revision: 1,
      definitionRevision: 1,
      stateRevision: 1,
      timeRuleRevision: 1,
      control: 'exhausted',
      standing: {
        kind: 'ready',
        generation: 1,
        reasons: [],
        authorityEvidence: [],
        since: DUE,
        observedAt: DUE,
      },
      nextOccurrence: null,
      predecessorId: null,
      successorId: null,
      promotedBy: null,
      promotedAt: null,
      discardedBy: null,
      discardedAt: null,
      sourceScheduleKey: null,
      archiveConfirmation,
      eligibleConsumed: 1,
      acceptedJobCount: 1,
      observedAt: DUE,
    })
  function world(read: ScheduleView | 'unread' | 'throws', issues = true) {
    const calls: unknown[] = []
    const reads: unknown[] = []
    const authorOf = archiveAuthorOf({
      personCalls: () => (issues ? 'person-calls' : undefined),
      calls: {
        call: async (...args) => {
          calls.push(args)
          return { kind: 'unknown', call: null }
        },
      },
      scheduleOf: async (...asked) => {
        reads.push(asked)
        if (read === 'throws') throw new Error('schedule failed')
        return read === 'unread' ? undefined : read
      },
    })
    return { authorOf, calls, reads }
  }
  const byPerson = deliveryOf()
  const byAgent = { ...deliveryOf({ author: AGENT }), scheduleId: SCHEDULE }
  const confirmed = { by: 'owner-1', at: DUE, targetRef: TARGET }
  const WAITS = {
    kind: 'unavailable',
    reason:
      'an agent made this schedule, and its owner has not confirmed this archive on the schedule',
  }

  it('is the person who made it; the call goes to the tenant and names the DRB, and the schedule is not read', async () => {
    const w = world('throws')
    const person = await w.authorOf(byPerson, target)
    const accepted = async () => undefined
    if (person.kind !== 'ready') throw new Error('not ready')
    await person.calling({ tool: 'Files', command: 'write' }, { a: 1 }, accepted)
    await person.calling({ tool: 'Files', command: 'write' }, {})
    const asker = { tenant: drbTenant, principal: 'person-calls' }
    expect([person.asker, person.by, w.calls, w.reads]).toEqual([
      asker,
      { kind: 'person', principal: 'person-1' },
      [
        [asker, { tool: 'Files', command: 'write' }, { a: 1 }, { drb: DRB, accepted }],
        [asker, { tool: 'Files', command: 'write' }, {}, { drb: DRB }],
      ],
      [],
    ])
  })

  it('is the owner who confirmed it, for a schedule an agent made: read from the schedule each time, for the target this delivery archives into', async () => {
    const w = world(viewOf(confirmed))
    const first = await w.authorOf(byAgent, target)
    const second = await w.authorOf(byAgent, target)
    if (first.kind !== 'ready' || second.kind !== 'ready') throw new Error('not ready')
    await first.calling({ tool: 'Files', command: 'write' }, {})
    const asker = { tenant: drbTenant, principal: 'person-calls' }
    expect([first.asker, first.by, second.by, w.calls, w.reads]).toEqual([
      asker,
      { kind: 'person', principal: 'owner-1' },
      { kind: 'person', principal: 'owner-1' },
      [[asker, { tool: 'Files', command: 'write' }, {}, { drb: DRB }]],
      [
        [owner, SCHEDULE],
        [owner, SCHEDULE],
      ],
    ])
  })

  it('waits while the owner has not confirmed, confirmed another target, or the schedule cannot be read: nothing is refused for good', async () => {
    const other = { ...confirmed, targetRef: `${DRB}:成品库.write:other.md` }
    const unread = { kind: 'unavailable', reason: 'the schedule of this Job cannot be read now' }
    expect([
      await world(viewOf(null)).authorOf(byAgent, target),
      await world(viewOf(other)).authorOf(byAgent, target),
      await world('unread').authorOf(byAgent, target),
      await world('throws').authorOf(byAgent, target),
    ]).toEqual([WAITS, WAITS, unread, unread])
  })

  it('never acts for a delivery an agent made when the schedule read says no confirmation is in question: it waits', async () => {
    const byPersonNow = ScheduleViewSchema.parse({
      ...viewOf(confirmed),
      author: { kind: 'human', actorRef: 'person-1' },
    })
    const w = world(byPersonNow)
    expect([await w.authorOf(byAgent, target), w.calls]).toEqual([WAITS, []])
  })

  it('is no one for the system, a Job of no schedule or author, a tenant that is none, nor while no call can be issued', async () => {
    const w = world(viewOf(confirmed))
    const system = ScheduleOwnerSchema.parse({ kind: 'system', systemScopeRef: 'deployment' })
    const none = ScheduleOwnerSchema.parse({
      kind: 'tenant',
      tenantId: 'not-a-tenant',
      ownerId: 'o',
    })
    expect([
      await w.authorOf(deliveryOf({ author: { kind: 'system', principalRef: 'sys' } }), target),
      await w.authorOf(deliveryOf({ author: AGENT }), target),
      await w.authorOf(deliveryOf({ author: null }), target),
      await w.authorOf({ ...byPerson, owner: system }, target),
      await w.authorOf({ ...byPerson, owner: none }, target),
      await world(viewOf(confirmed), false).authorOf(byPerson, target),
      await world(viewOf(confirmed), false).authorOf(byAgent, target),
      w.reads,
    ]).toEqual([
      {
        kind: 'blocked',
        reason: 'a schedule the system made has no person or agent to archive as',
      },
      { kind: 'blocked', reason: 'a Job of no schedule has no owner to confirm it' },
      { kind: 'blocked', reason: 'a Job of no schedule has no author to archive as' },
      { kind: 'blocked', reason: 'a schedule of the system has no tenant to archive in' },
      { kind: 'blocked', reason: 'the owner of the schedule names no tenant' },
      { kind: 'unavailable', reason: 'the call of a person cannot be made now' },
      { kind: 'unavailable', reason: 'the call of a person cannot be made now' },
      [],
    ])
  })
})
