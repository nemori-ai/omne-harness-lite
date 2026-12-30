import type {
  ScheduleAuthor,
  ScheduleInstant,
  ScheduleNotice,
  ScheduleNoticeAnswer,
  ScheduleNoticeEvent,
  ScheduleNoticeSink,
  ScheduleNoticeStanding,
  ScheduleNoticeState,
  ScheduleOwner,
  SchedulePurpose,
} from '@omne-harness/schedule-contract'
import type { JobFacts } from './job.ts'
import type { DispatchCommand } from './types.ts'

/** Whether one event of a Job was handed over, kept apart from how the work ended. */
export type NoticeFacts = Readonly<{
  state: ScheduleNoticeState
  ref: string | null
  refusal: string | null
}>

export type DispatchNotice = Readonly<{ notice: ScheduleNotice; facts: NoticeFacts }>

export type NoticeStep = Readonly<{ kind: 'move'; next: NoticeFacts }> | Readonly<{ kind: 'same' }>

/** A session made anew for each period is no place a person knows; where it returns to, or was arranged in, is. */
export function sessionBehind(
  purpose: SchedulePurpose,
  author: ScheduleAuthor | null,
): string | null {
  const work = purpose.kind === 'execution' ? purpose.work : null
  if (work?.kind === 'agent') {
    if (work.session.mode === 'existing') return work.session.sessionRef
    if (work.returnTo !== null) return work.returnTo.targetRef
  }
  return author?.kind === 'agent' ? author.originatingSessionRef : null
}

/** The events one step of a Job makes happen: entering running, being blocked, and the way it concluded (only a concluded Job has an outcome). */
export function noticesOf(
  before: JobFacts,
  after: JobFacts,
): readonly Exclude<ScheduleNoticeEvent, 'due' | `result.${string}`>[] {
  if (before.state === after.state) return []
  if (after.state === 'running') return ['started']
  if (after.state === 'blocked') return ['blocked']
  return after.outcome === null ? [] : [after.outcome]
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

export type NoticePorts = Readonly<{
  owner: ScheduleOwner
  notices: (() => ScheduleNoticeSink | undefined) | undefined
  commit(command: DispatchCommand): Promise<boolean>
}>

const answerOf = async (
  sink: ScheduleNoticeSink,
  item: DispatchNotice,
): Promise<ScheduleNoticeAnswer | ScheduleNoticeStanding> => {
  try {
    return item.facts.state === 'unknown'
      ? await sink.query(item.notice)
      : await sink.hand(item.notice)
  } catch {
    return { kind: 'unknown' }
  }
}

/** Hands one event to whoever tells people, or asks after an unknown one first; the Job's facts are never touched. */
export async function handNotice(
  ports: NoticePorts,
  item: DispatchNotice,
  at: ScheduleInstant,
): Promise<number> {
  const sink = ports.notices?.()
  if (sink === undefined) return 0
  if (item.facts.state !== 'pending' && item.facts.state !== 'unknown') return 0
  const step = advanceNotice(item.facts, await answerOf(sink, item))
  if (step.kind !== 'move') return 0
  const { jobId, event } = item.notice
  const command: DispatchCommand = {
    kind: 'notice',
    owner: ports.owner,
    jobId,
    event,
    from: item.facts,
    next: step.next,
    at,
  }
  return Number(await ports.commit(command))
}
