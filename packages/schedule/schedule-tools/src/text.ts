import {
  archiveStandingOf,
  type ScheduleCandidate,
  type ScheduleCommandResult,
  type ScheduleDomainError,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { ToolCallError, type CallFailure } from '@omne-harness/tool-contract/provider'
import { refusalOf, type Called } from './refusals.ts'

export function upcomingOf(candidate: ScheduleCandidate) {
  return {
    at: candidate.scheduledAt,
    local: candidate.adjustedLocal,
    calendar: candidate.basis.calendarId,
    version: candidate.basis.calendarVersionId,
    ...(candidate.dueAt === null ? {} : { dueAt: candidate.dueAt }),
  }
}

const AWAITING =
  'the owner confirms this archive once on the schedule; until then each period waits and nothing is stored'

/** The archive of a schedule an agent made, while it concerns the owner: waiting for the confirmation, or who gave it. */
function archiveOf(view: ScheduleView) {
  const standing = archiveStandingOf(view)
  if (standing.kind === 'not-needed') return {}
  const target = standing.targetRef
  return standing.kind === 'awaiting'
    ? { archive: { state: 'awaiting', target, next: AWAITING } }
    : { archive: { state: 'confirmed', target, by: standing.by, at: standing.at } }
}

export function summaryOf(view: ScheduleView) {
  const { author } = view
  return {
    schedule: view.scheduleId,
    label: view.definition.label,
    control: view.control,
    revision: view.revision,
    author:
      author.kind === 'agent'
        ? `agent session=${author.originatingSessionRef} call=${author.originatingCallRef}`
        : author.kind,
    next: view.nextOccurrence === null ? null : upcomingOf(view.nextOccurrence),
    ...(view.subscription === null ? {} : { subscription: view.subscription }),
    ...archiveOf(view),
  }
}

export const doneLine = (command: string, value: unknown): Answer =>
  succeed(`done Schedules ${command}\n${JSON.stringify(value)}`)

export type Answer = Outcome<string, CallFailure>

export const refused = (called: Called, error: ScheduleDomainError): Answer =>
  fail(refusalOf(called, error))

export const lookedUpBy = (operation: string): Answer =>
  fail({
    kind: 'unknown',
    what: 'the write happened',
    look: `Schedules recover of operation ${operation}`,
  })

export function written(called: Called, result: ScheduleCommandResult<ScheduleView>): Answer {
  if (result.kind === 'rejected') return refused(called, result.error)
  if (result.kind === 'unknown') return lookedUpBy(result.operationRef)
  return doneLine(called.command, { ...summaryOf(result.value), operation: result.operationRef })
}

export const servicesOf = {
  Schedules: 'the schedule services do not answer now',
  Jobs: 'the Job services do not answer now',
} as const
export const silent = (tool: Called['tool']): Answer =>
  fail({ kind: 'fault', what: servicesOf[tool], effect: 'none' })
export const notSetUp = (tool: Called['tool']): Answer =>
  fail({
    kind: 'closed',
    why: `${tool} are not set up for this session`,
    instead: 'go on without them, and tell the person',
  })
export const notTheOwner = (tool: Called['tool']): Answer =>
  fail({
    kind: 'denied',
    why: `this call does not act for the owner of these ${tool}`,
    change: null,
  })

export async function answeredOrThrown(answer: Promise<Answer>): Promise<string> {
  const read = await answer
  if ('failure' in read) throw new ToolCallError(read.failure)
  return read.ok
}
