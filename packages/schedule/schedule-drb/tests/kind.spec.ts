import type { Asker, Json, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'
import {
  ScheduleDefinitionSchema,
  ScheduleViewSchema,
  type ScheduleControl,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { createScheduleKind, type ScheduleLook } from '@omne-harness/schedule-drb'
import { describe, expect, it } from 'vitest'

const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
const ROLE: Role = { name: 'digest', purpose: 'the morning digest' }
const ID = '00000000-0000-4000-8000-000000000001'
const NOW = '2026-11-04T00:00:00.000Z'
const NOT_FOUND = 'no schedule of this id, or you may not see it'
const member = (scope?: Json): ResourceRef => ({
  kind: 'schedule',
  identity: ID,
  ...(scope === undefined ? {} : { scope }),
})

const WORK = {
  kind: 'program',
  programRef: 'drb.idle-check',
  input: null,
} as const
const reminder = {
  kind: 'reminder',
  content: { title: null, body: 'Make tea' },
  admissionPolicy: 'reminder-window-v1',
  overlap: 'parallel',
} as const
const execution = {
  kind: 'execution',
  scope: { kind: 'fleet' },
  catchUp: { kind: 'none' },
  overlap: 'skip',
  misfire: { kind: 'lapse' },
  work: WORK,
} as const

type Standing = 'ready' | 'blocked' | 'terminallyInvalidated'
function viewOf(
  control: ScheduleControl,
  standing: Standing = 'ready',
  purpose: unknown = execution,
): ScheduleView {
  return ScheduleViewSchema.parse({
    scheduleId: ID,
    owner: { kind: 'tenant', tenantId: 't1', ownerId: 'alice' },
    author: { kind: 'human', actorRef: 'alice' },
    createdBy: 'alice',
    createdAt: NOW,
    definition: ScheduleDefinitionSchema.parse({
      label: 'Morning digest',
      recurrence: { kind: 'once', localAt: '2026-11-05T09:00:00' },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose,
    }),
    revision: 4,
    definitionRevision: 2,
    stateRevision: 2,
    timeRuleRevision: 1,
    control,
    standing: {
      kind: standing,
      generation: 1,
      reasons: standing === 'ready' ? [] : ['calendar-missing'],
      authorityEvidence: [],
      since: NOW,
      observedAt: NOW,
    },
    nextOccurrence: null,
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
    eligibleConsumed: 0,
    acceptedJobCount: 0,
    observedAt: NOW,
  })
}

/** The schedule port as a double: it answers what the test sets, and keeps every id asked. */
function world(answer: ScheduleLook | Error = { kind: 'read', view: viewOf('active') }) {
  const asked: string[] = []
  const kind = createScheduleKind({
    async view(asker, schedule) {
      expect(asker).toEqual(ASKER)
      asked.push(schedule)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  return { kind, asked }
}
const read = (view: ScheduleView): ScheduleLook => ({ kind: 'read', view })
const UNSEEN: ScheduleLook = { kind: 'read', view: null }
const DOWN: ScheduleLook = { kind: 'unavailable', reason: 'the schedule row is not there' }

describe('recognising a member', () => {
  it('names no member with a scope, and asks nothing', async () => {
    const w = world()
    expect(await w.kind.resolve(member({ job: 'j1' }), ASKER)).toEqual({ state: 'not-found' })
    expect(w.asked).toEqual([])
  })

  it.each([
    [
      'one seen',
      read(viewOf('active')),
      { state: 'found', title: 'Morning digest', describe: '安排 Morning digest' },
    ],
    ['one not seen', UNSEEN, { state: 'not-found' }],
    ['one that cannot be read', DOWN, { state: 'basis-unavailable', reason: DOWN.reason }],
    [
      'one whose port throws',
      new Error('boom'),
      { state: 'basis-unavailable', reason: 'schedule could not be asked: boom' },
    ],
  ])('%s', async (_, answer, resolved) => {
    const w = world(answer)
    expect(await w.kind.resolve(member(), ASKER)).toEqual(resolved)
    expect(w.asked).toEqual([ID])
  })
})

describe('whether a member is usable now: in use, paused, blocked or ended', () => {
  const ended = (control: string) => ({
    state: 'unavailable',
    reason: `the schedule has ended (${control})`,
  })
  it.each([
    ['active and ready is in use', viewOf('active'), { state: 'ready' }],
    [
      'paused waits to be resumed',
      viewOf('paused'),
      { state: 'missing', condition: 'the schedule is paused', next: 'resume it' },
    ],
    [
      'a draft waits to be promoted',
      viewOf('draft'),
      { state: 'missing', condition: 'the schedule is a draft', next: 'promote it' },
    ],
    [
      'blocked says why',
      viewOf('active', 'blocked'),
      { state: 'unavailable', reason: 'the schedule is blocked: calendar-missing' },
    ],
    ['stopped has ended', viewOf('stopped'), ended('stopped')],
    ['exhausted has ended', viewOf('exhausted'), ended('exhausted')],
    ['discarded has ended', viewOf('discarded'), ended('discarded')],
    ['superseded has ended', viewOf('superseded'), ended('superseded')],
    [
      'invalidated for good has ended, with its reasons',
      viewOf('active', 'terminallyInvalidated'),
      ended('calendar-missing'),
    ],
  ])('%s', async (_, view, availability) => {
    expect(await world(read(view)).kind.availability(member(), ASKER)).toEqual(availability)
  })

  it.each([
    ['not seen', UNSEEN, { state: 'unavailable', reason: NOT_FOUND }],
    ['not readable', DOWN, { state: 'basis-unavailable', reason: DOWN.reason }],
  ])('a schedule %s', async (_, answer, availability) => {
    expect(await world(answer).kind.availability(member(), ASKER)).toEqual(availability)
  })
})

const strip = (specs: readonly Record<string, unknown>[]) =>
  specs.map(({ bind: _bind, summary: _summary, ...rest }) => rest)
const withReason = { type: 'object', properties: { reason: { type: 'string' } } }
const none = { type: 'object', properties: {} }
const control = (name: 'pause' | 'resume') => ({
  name,
  parameters: withReason,
  target: { tool: 'Schedules', command: name },
  effect: 'internal',
})
const SHOW = {
  name: 'show',
  parameters: none,
  target: { tool: 'Schedules', command: 'show' },
  effect: 'internal',
}

describe('the operations of a member', () => {
  it('runs the work once, pauses, resumes and shows a schedule that executes', async () => {
    const offered = await world().kind.operations(member(), ROLE, ASKER)
    if (offered.state !== 'supported') throw new Error('expected operations')
    expect(strip(offered.value)).toEqual([
      {
        name: 'run',
        parameters: none,
        target: { tool: 'Jobs', command: 'start' },
        effect: 'external',
      },
      control('pause'),
      control('resume'),
      SHOW,
    ])
  })

  it('has nothing to run in a reminder', async () => {
    const offered = await world(read(viewOf('active', 'ready', reminder))).kind.operations(
      member(),
      ROLE,
      ASKER,
    )
    if (offered.state !== 'supported') throw new Error('expected operations')
    expect(strip(offered.value)).toEqual([control('pause'), control('resume'), SHOW])
  })

  it('has none for a schedule not seen, and throws when it cannot be read', async () => {
    expect(await world(UNSEEN).kind.operations(member(), ROLE, ASKER)).toEqual({
      state: 'unsupported',
      reason: NOT_FOUND,
    })
    await expect(world(DOWN).kind.operations(member(), ROLE, ASKER)).rejects.toThrow(DOWN.reason)
  })

  it.each([
    ['run gives the work of the schedule', 'run', {}, { ok: true, arguments: { work: WORK } }],
    [
      'run refuses other work',
      'run',
      { work: { ...WORK, programRef: 'other' } },
      { ok: false, reason: 'this member fixes work; the value given leaves it' },
    ],
    [
      'pause names the schedule and the revision read',
      'pause',
      { reason: 'away' },
      { ok: true, arguments: { reason: 'away', schedule: ID, revision: 4 } },
    ],
    [
      'resume takes the same schedule again',
      'resume',
      { schedule: ID },
      { ok: true, arguments: { schedule: ID, revision: 4 } },
    ],
    [
      'resume refuses another schedule',
      'resume',
      { schedule: '00000000-0000-4000-8000-000000000002' },
      { ok: false, reason: 'this member fixes schedule; the value given leaves it' },
    ],
    [
      'show refuses an input that is no object',
      'show',
      [ID],
      { ok: false, reason: 'the input is not an object of parameters' },
    ],
    ['show names the schedule', 'show', null, { ok: true, arguments: { schedule: ID } }],
  ])('%s', async (_, name, input, bound) => {
    const offered = await world().kind.operations(member(), ROLE, ASKER)
    if (offered.state !== 'supported') throw new Error('expected operations')
    const spec = offered.value.find(each => each.name === name)
    expect(spec?.bind(input as Json, undefined)).toEqual(bound)
  })
})

describe('the changes of a member', () => {
  it.each([
    [
      'observable on its Jobs, about this schedule',
      read(viewOf('active')),
      {
        state: 'observable',
        source: 'schedule.jobs',
        filter: { scope: { kind: 'subject', equals: ID } },
      },
    ],
    ['unsupported when not seen', UNSEEN, { state: 'unsupported', reason: NOT_FOUND }],
  ])('%s', async (_, answer, changes) => {
    expect(await world(answer).kind.changes(member(), ASKER)).toEqual(changes)
  })

  it('throws when the schedule cannot be read; gives a session nothing; settles nothing', async () => {
    await expect(world(DOWN).kind.changes(member(), ASKER)).rejects.toThrow(DOWN.reason)
    const { kind } = world()
    expect(await kind.contributes(member(), ASKER)).toEqual({ roots: [], layer: [] })
    expect(await kind.settle(member(), 'release', 'drb_1' as never, ASKER)).toEqual({
      state: 'done',
    })
  })
})
