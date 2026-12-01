import type {
  ScheduleNotice,
  ScheduleNoticeAnswer,
  ScheduleNoticeEvent,
  ScheduleNoticeStanding,
  ScheduleNoticeState,
} from '@omne-harness/schedule-contract'
import type { JobFacts } from './job.ts'

/** Whether one event of a Job was handed over, kept apart from how the work ended. */
export type NoticeFacts = Readonly<{
  state: ScheduleNoticeState
  ref: string | null
  refusal: string | null
}>

export type DispatchNotice = Readonly<{ notice: ScheduleNotice; facts: NoticeFacts }>

export type NoticeStep = Readonly<{ kind: 'move'; next: NoticeFacts }> | Readonly<{ kind: 'same' }>

/** The events one step of a Job makes happen: entering running, being blocked, and the way it concluded. */
export function noticesOf(
  before: JobFacts,
  after: JobFacts,
): readonly Exclude<ScheduleNoticeEvent, 'due'>[] {
  if (before.state === after.state) return []
  if (after.state === 'running') return ['started']
  if (after.state === 'blocked') return ['blocked']
  return after.state === 'concluded' && after.outcome !== null ? [after.outcome] : []
}

/** The table of one notice: an answer hands or refuses it for good, an unknown one is asked about before it is handed again. */
export function advanceNotice(
  facts: NoticeFacts,
  signal: ScheduleNoticeAnswer | ScheduleNoticeStanding,
): NoticeStep {
  if (facts.state === 'handed' || facts.state === 'refused') return { kind: 'same' }
  if (signal.kind === 'taken')
    return { kind: 'move', next: { state: 'handed', ref: signal.ref, refusal: null } }
  if (signal.kind === 'refused')
    return { kind: 'move', next: { state: 'refused', ref: null, refusal: signal.reason } }
  const next = signal.kind === 'unknown' ? 'unknown' : signal.kind === 'absent' ? 'pending' : null
  return next === null || next === facts.state
    ? { kind: 'same' }
    : { kind: 'move', next: { ...facts, state: next } }
}
