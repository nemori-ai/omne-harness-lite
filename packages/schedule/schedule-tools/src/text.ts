import {
  archiveStandingOf,
  type ScheduleCandidate,
  type ScheduleCommandResult,
  type ScheduleDomainError,
  type ScheduleView,
} from '@omne-harness/schedule-contract'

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

export const doneLine = (command: string, value: unknown) =>
  `done Schedules ${command}\n${JSON.stringify(value)}`

const KIND: Partial<Record<ScheduleDomainError['code'], string>> = {
  forbidden: 'not_found',
  not_found: 'not_found',
  revision_conflict: 'conflict',
  operation_key_conflict: 'conflict',
  stale_basis: 'conflict',
  capacity_exceeded: 'limited',
  invalid_input: 'invalid',
  invalid_transition: 'invalid',
  unsupported_rule: 'invalid',
  invalid_timezone: 'invalid',
  no_future_slot: 'invalid',
  coverage_insufficient: 'coverage_insufficient',
  missing_environment: 'not_configured',
  environment_incoherent: 'not_configured',
  unknown_calendar_version: 'coverage_insufficient',
  unknown_feature: 'invalid',
  invalid_parameters: 'invalid',
  not_controllable: 'invalid',
  already_subscribed: 'conflict',
}

/** One line for a refusal: <kind> reason=<why> code=<domain code>. */
export function refusalLine(error: ScheduleDomainError): string {
  const kind = KIND[error.code] ?? 'unavailable'
  return `${kind} reason=${error.message} code=${error.code}`
}

export function writeLine(command: string, result: ScheduleCommandResult<ScheduleView>): string {
  if (result.kind === 'rejected') return refusalLine(result.error)
  if (result.kind === 'unknown')
    return `unknown reason=the write may or may not have happened; call recover with this operation operation=${result.operationRef}`
  return doneLine(command, { ...summaryOf(result.value), operation: result.operationRef })
}

const ANSWERED = /^(done|unknown|not_committed) /u

/** A line that did what was asked, or does not know, is the result; any other line fails the call with it. */
export async function answeredOrFailed(line: Promise<string>): Promise<string> {
  const said = await line
  if (!ANSWERED.test(said)) throw new Error(said)
  return said
}
