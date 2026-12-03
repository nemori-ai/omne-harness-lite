import { describe, expect, it } from 'vitest'
import {
  ScheduleDefinitionSchema,
  ScheduleViewSchema,
  archiveStandingFor,
  archiveStandingOf,
  scheduleArchiveTarget,
  type ScheduleDefinition,
  type ScheduleView,
} from '@omne-harness/schedule-contract'

const AT = '2026-12-01T09:00:00.000Z'
const TARGET = 'drb_1:products.keep:daily.md'
const OTHER = 'drb_1:products.keep:other.md'
const AGENT = {
  kind: 'agent',
  actorRef: 'agent-1',
  originatingSessionRef: 'ses-1',
  originatingCallRef: 'call-0',
}
const HUMAN = { kind: 'human', actorRef: 'acc-1' }
const SYSTEM = { kind: 'system', principalRef: 'sys' }
const base = {
  label: 'daily',
  recurrence: { kind: 'cron', expression: '0 9 * * *', begin: '2026-12-01T00:00:00', until: null },
  limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
  binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
  calendarOverlay: null,
}
const execution = (work: unknown) => ({
  kind: 'execution',
  work,
  scope: { kind: 'fleet' },
  catchUp: { kind: 'none' },
  overlap: 'skip',
  misfire: null,
})
/** Agent work that archives each period into `targetRef`, or nowhere. */
const working = (targetRef: string | null): ScheduleDefinition =>
  ScheduleDefinitionSchema.parse({
    ...base,
    purpose: execution({
      kind: 'agent',
      instruction: { purpose: 'write the daily note' },
      session: { mode: 'existing', sessionRef: 'ses-1' },
      materials: [],
      returnTo: null,
      resultPolicy: {
        audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
        publication: { kind: 'provider', providerRef: 'session' },
        resultSeriesId: null,
        attention: 'silent',
        archive:
          targetRef === null
            ? { kind: 'none' }
            : { kind: 'provider', providerRef: 'drb', targetRef },
      },
    }),
  })
const program = ScheduleDefinitionSchema.parse({
  ...base,
  purpose: execution({ kind: 'program', programRef: 'probe', input: {} }),
})
const reminder = ScheduleDefinitionSchema.parse({
  ...base,
  purpose: {
    kind: 'reminder',
    content: { title: null, body: 'tea' },
    admissionPolicy: 'reminder-window-v1',
    overlap: 'parallel',
  },
})

function viewOf(author: unknown, definition: ScheduleDefinition, confirmed?: string): ScheduleView {
  const standing = {
    kind: 'ready',
    generation: 1,
    reasons: [],
    authorityEvidence: [],
    since: AT,
    observedAt: AT,
  }
  return ScheduleViewSchema.parse({
    scheduleId: '00000000-0000-4000-8000-000000000001',
    owner: { kind: 'tenant', tenantId: 't', ownerId: 'acc-1' },
    author,
    createdBy: 'x',
    createdAt: AT,
    definition,
    revision: 1,
    definitionRevision: 1,
    stateRevision: 1,
    timeRuleRevision: 1,
    control: 'active',
    standing,
    nextOccurrence: null,
    predecessorId: null,
    successorId: null,
    promotedBy: null,
    promotedAt: null,
    discardedBy: null,
    discardedAt: null,
    sourceScheduleKey: null,
    ...(confirmed === undefined
      ? {}
      : { archiveConfirmation: { by: 'acc-1', at: AT, targetRef: confirmed } }),
    eligibleConsumed: 0,
    acceptedJobCount: 0,
    observedAt: AT,
  })
}

describe('where a schedule archives', () => {
  it('is the target of agent work whose result policy names an archive provider; any other schedule archives nowhere', () => {
    expect([working(TARGET), working(null), program, reminder].map(scheduleArchiveTarget)).toEqual([
      TARGET,
      null,
      null,
      null,
    ])
  })
})

describe('whether an archive waits for the owner of the schedule', () => {
  const NONE = { kind: 'not-needed' }
  const WAITS = { kind: 'awaiting', targetRef: TARGET }
  const CONFIRMED = { kind: 'confirmed', targetRef: TARGET, by: 'acc-1', at: AT }

  it('a view stored before confirmations reads as one with none', () => {
    expect(viewOf(AGENT, working(TARGET)).archiveConfirmation).toBeNull()
  })

  it('by author and confirmation: only a schedule an agent made waits, until that very target is confirmed', () => {
    const cells = [HUMAN, SYSTEM, AGENT].flatMap(author =>
      [undefined, TARGET, OTHER].map(confirmed =>
        archiveStandingOf(viewOf(author, working(TARGET), confirmed)),
      ),
    )
    expect(cells).toEqual([NONE, NONE, NONE, NONE, NONE, NONE, WAITS, CONFIRMED, WAITS])
  })

  it('a schedule that archives nowhere has nothing to wait for, whoever made it and whatever was confirmed', () => {
    expect([
      archiveStandingOf(viewOf(AGENT, working(null))),
      archiveStandingOf(viewOf(AGENT, working(null), TARGET)),
      archiveStandingOf(viewOf(AGENT, reminder)),
      archiveStandingOf(viewOf(AGENT, program)),
    ]).toEqual([NONE, NONE, NONE, NONE])
  })

  it('is asked for the target of one delivery: the confirmation counts for the target it names and no other', () => {
    const view = viewOf(AGENT, working(OTHER), TARGET)
    expect([
      archiveStandingFor(view, TARGET),
      archiveStandingFor(view, OTHER),
      archiveStandingFor(view, null),
      archiveStandingOf(view),
      archiveStandingFor(viewOf(HUMAN, working(TARGET)), TARGET),
    ]).toEqual([
      CONFIRMED,
      { kind: 'awaiting', targetRef: OTHER },
      NONE,
      { kind: 'awaiting', targetRef: OTHER },
      NONE,
    ])
  })
})
