import {
  ScheduleDefinitionSchema,
  ScheduleViewSchema,
  type ScheduleControl,
  type ScheduleView,
} from '@omne-harness/schedule-contract'

export const ID = '00000000-0000-4000-8000-000000000001'
export const NOW = '2026-11-04T00:00:00.000Z'
export const JOB_EVENTS = ['started', 'succeeded', 'failed', 'cancelled', 'blocked']

export const WORK = {
  kind: 'program',
  programRef: 'drb.idle-check',
  input: null,
} as const
export const reminder = {
  kind: 'reminder',
  content: { title: null, body: 'Make tea' },
  admissionPolicy: 'reminder-window-v1',
  overlap: 'parallel',
} as const
export const execution = {
  kind: 'execution',
  scope: { kind: 'fleet' },
  catchUp: { kind: 'none' },
  overlap: 'skip',
  misfire: { kind: 'lapse' },
  work: WORK,
} as const

export type Standing = 'ready' | 'blocked' | 'terminallyInvalidated'
export function viewOf(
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
