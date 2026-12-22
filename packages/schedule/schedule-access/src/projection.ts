import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import {
  archiveStandingOf,
  completeAgentWork,
  completeDefinition,
  ScheduleDefinitionSchema,
  ScheduleInstructionSchema,
  ScheduleWorkSchema,
  type CompletedWork,
  type ScheduleSessionDefaults,
  type ScheduleCandidate,
  type ScheduleDefinition,
  type ScheduleDomainError,
  type ScheduleInstruction,
  type ScheduleExecutionRow,
  type ScheduleFeatureInfo,
  type ScheduleSubscription,
  type ScheduleJobDelivery,
  type ScheduleJobDetail,
  type ScheduleJobNotice,
  type ScheduleJobRun,
  type ScheduleRevisionView,
  type ScheduleWork,
  type ScheduleView,
} from '@omne-harness/schedule-contract'

const LIMITS = {
  maxBytes: 1_048_576,
  maxDepth: 32,
  maxItems: 10_000,
  maxMembers: 256,
  maxStringLength: 65_536,
  maxNumberLength: 64,
}

export function treeOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new TypeError('schedule-access: a view is not JSON')
  return read.value
}

/** Why what the client sent was not read: the completion refused it, or what it leaves out could not be filled in now. */
export type Unread =
  | Readonly<{ unread: 'refused'; reason: string }>
  | Readonly<{ unread: 'basis-unavailable' }>
const unreadOf = (stop: Exclude<CompletedWork, { kind: 'completed' }>): Unread =>
  stop.kind === 'refused' ? { unread: 'refused', reason: stop.reason } : { unread: stop.kind }

/** A definition the client sends: completed for a person, then judged by the schedule's own schema. Undefined: the schema refuses it. */
export function definitionOf(
  tree: JsonValue,
  defaults: ScheduleSessionDefaults,
): ScheduleDefinition | Unread | undefined {
  const completed = completeDefinition(JSON.parse(writeJsonText(tree)), defaults)
  if (completed.kind !== 'completed') return unreadOf(completed)
  const parsed = ScheduleDefinitionSchema.safeParse(completed.definition)
  return parsed.success ? parsed.data : undefined
}

export function instructionOf(tree: JsonValue): ScheduleInstruction | undefined {
  const parsed = ScheduleInstructionSchema.safeParse(JSON.parse(writeJsonText(tree)))
  return parsed.success ? parsed.data : undefined
}

export function workOf(
  tree: JsonValue,
  defaults: ScheduleSessionDefaults,
): ScheduleWork | Unread | undefined {
  const completed = completeAgentWork(JSON.parse(writeJsonText(tree)), defaults)
  if (completed.kind !== 'completed') return unreadOf(completed)
  const parsed = ScheduleWorkSchema.safeParse(completed.work)
  return parsed.success ? parsed.data : undefined
}

/** The schedule keeps instants as text; the protocol carries them as instants. */
export function instantOf(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new TypeError('schedule-access: the schedule kept an invalid instant')
  return parsed.value
}

export function upcomingOf(candidate: ScheduleCandidate) {
  return {
    at: instantOf(candidate.scheduledAt),
    local: candidate.adjustedLocal as string,
    calendar: candidate.basis.calendarId,
    version: candidate.basis.calendarVersionId,
    ...(candidate.dueAt === null ? {} : { dueAt: instantOf(candidate.dueAt) }),
  }
}

function subscriptionOf(subscription: ScheduleSubscription) {
  const parameters = treeOf(subscription.parameters)
  if (parameters.kind !== 'object') throw new TypeError('schedule-access: parameters are an object')
  return { ...subscription, parameters }
}

/** A feature as the protocol lists it: each declared parameter by name, with its default. */
export function featureOf(feature: ScheduleFeatureInfo) {
  return {
    ...feature,
    parameters: Object.entries(feature.parameters).map(([name, parameter]) => ({
      name,
      kind: parameter.kind,
      title: parameter.title,
      default: treeOf(parameter.default),
    })),
  }
}

function authorOf(view: ScheduleView) {
  const { author } = view
  if (author.kind === 'agent')
    return { kind: 'agent' as const, session: author.originatingSessionRef }
  return { kind: author.kind }
}

export function cardOf(view: ScheduleView) {
  return {
    schedule: view.scheduleId as string,
    label: view.definition.label,
    control: view.control,
    standing: view.standing.kind,
    author: authorOf(view),
    next: view.nextOccurrence === null ? null : upcomingOf(view.nextOccurrence),
    revision: view.revision,
    recurrence: treeOf(view.definition.recurrence),
    ...(view.subscription === null ? {} : { subscription: subscriptionOf(view.subscription) }),
  }
}

type Archive =
  | Readonly<{ state: 'awaiting'; target: string }>
  | Readonly<{ state: 'confirmed'; target: string; by: string; at: ReturnType<typeof instantOf> }>

function archiveOf(view: ScheduleView): { archive?: Archive } {
  const standing = archiveStandingOf(view)
  if (standing.kind === 'not-needed') return {}
  const target = standing.targetRef
  if (standing.kind === 'awaiting') return { archive: { state: 'awaiting', target } }
  const { by, at } = standing
  return { archive: { state: 'confirmed', target, by, at: instantOf(at) } }
}

export function detailOf(view: ScheduleView) {
  return {
    ...cardOf(view),
    createdAt: instantOf(view.createdAt),
    definition: treeOf(view.definition),
    ...(view.standing.kind === 'ready' ? {} : { reasons: [...view.standing.reasons] }),
    ...archiveOf(view),
  }
}

export function revisionOf(view: ScheduleRevisionView) {
  return {
    revision: view.revision,
    action: view.action,
    actor: view.actor.kind,
    at: instantOf(view.occurredAt),
  }
}

type Refusal =
  | Readonly<{ outcome: 'denied' | 'basis-unavailable' | 'limited' | 'not-visible' }>
  | Readonly<{ outcome: 'unsupported' | 'conflict'; code: string }>
  | Readonly<{ outcome: 'invalid'; code: string; reason: string }>

const INVALID = new Set([
  'invalid_input',
  'unsupported_rule',
  'invalid_timezone',
  'invalid_transition',
  'no_future_slot',
  'unknown_feature',
  'invalid_parameters',
])
const UNSUPPORTED = new Set([
  'missing_environment',
  'environment_incoherent',
  'unknown_calendar_version',
  'coverage_insufficient',
  'search_limit',
  'not_controllable',
  'feature_unavailable',
])
const CONFLICT = new Set([
  'revision_conflict',
  'stale_basis',
  'stale_cursor',
  'operation_key_conflict',
  'preparation_conflict',
  'already_subscribed',
])

/** One kind per domain error; another tenant's schedule and a missing one answer the same. */
export function refusalOf(error: ScheduleDomainError): Refusal {
  if (error.code === 'forbidden' || error.code === 'not_found') return { outcome: 'not-visible' }
  if (error.code === 'unauthenticated') return { outcome: 'denied' }
  if (error.code === 'capacity_exceeded') return { outcome: 'limited' }
  if (INVALID.has(error.code))
    return { outcome: 'invalid', code: error.code, reason: error.message }
  if (UNSUPPORTED.has(error.code)) return { outcome: 'unsupported', code: error.code }
  if (CONFLICT.has(error.code)) return { outcome: 'conflict', code: error.code }
  return { outcome: 'basis-unavailable' }
}

type JobSummary = ScheduleJobDetail['job']

/** Where a Job stands, read the same way for execution and notification bodies. */
const at = (text: string | null) => (text === null ? null : instantOf(text))

export function jobCardOf(job: JobSummary, run: ScheduleJobRun, reason: string | null) {
  const { body } = job
  const concluded =
    body.kind === 'execution'
      ? body.executionState === 'concluded'
        ? body.outcome
        : null
      : (({ durableAvailable: 'succeeded', failed: 'failed', cancelled: 'cancelled' } as const)[
          body.primaryOutcome as 'durableAvailable' | 'failed' | 'cancelled'
        ] ?? null)
  const state =
    body.kind === 'execution' ? body.executionState : concluded === null ? 'running' : 'concluded'
  return {
    job: job.jobId as string,
    state,
    outcome: concluded,
    stop: job.stopState,
    origin: run.origin,
    acceptedAt: instantOf(job.acceptedAt),
    startedAt: at(run.startedAt),
    endedAt: at(run.endedAt),
    reason,
  }
}

export function historyRowOf(row: ScheduleExecutionRow) {
  const at = instantOf(row.originalScheduledAt)
  if (row.kind === 'direct')
    return {
      kind: 'direct',
      row: row.rowRef,
      at,
      job: jobCardOf(row.job, row.run, row.run.reason),
    } as const
  if (row.kind === 'lapse')
    return {
      kind: 'lapse',
      row: row.rowRef,
      schedule: row.scheduleId as string,
      at,
      through: instantOf(row.through),
      cause: row.cause,
      reason: row.reason,
      count: row.count,
      selected: row.selected,
    } as const
  return {
    kind: 'slot',
    row: row.rowRef,
    schedule: row.scheduleId as string,
    at,
    local: row.candidate.adjustedLocal as string,
    disposition: row.receipt?.disposition ?? 'prepared',
    reason: row.receipt?.reasonCode ?? 'prepared',
    job: row.job === null || row.run === null ? null : jobCardOf(row.job, row.run, row.run.reason),
  } as const
}

function whereOf(where: ScheduleJobDetail['executionWhere']) {
  if (where === null) return null
  if (where.kind === 'program')
    return { kind: 'program' as const, program: where.programRef, execution: where.executionRef }
  const account =
    where.account === null
      ? null
      : {
          definition: where.account.adopted,
          outcome: where.account.outcome,
          deliverables: where.account.deliverables,
          since: where.account.since,
          run: where.account.run,
        }
  return { kind: 'session' as const, session: where.sessionRef, account }
}

const V3_NOTICE_EVENTS = ['started', 'succeeded', 'failed', 'cancelled', 'blocked', 'due'] as const
type V3Notice = ScheduleJobNotice & Readonly<{ event: (typeof V3_NOTICE_EVENTS)[number] }>
const sayableInV3 = (notice: ScheduleJobNotice): notice is V3Notice =>
  (V3_NOTICE_EVENTS as readonly string[]).includes(notice.event)

function deliveryOf(delivery: ScheduleJobDelivery) {
  const { result } = delivery
  return {
    ...delivery,
    at: instantOf(delivery.at),
    result: { ...result, scheduledAt: at(result.scheduledAt) },
  } as const
}

export function jobDetailOf(detail: ScheduleJobDetail) {
  const work = detail.purpose.kind === 'execution' ? detail.purpose.work : null
  return {
    ...jobCardOf(detail.job, detail.run, detail.reason),
    schedule: detail.scheduleId as string | null,
    slot: detail.slot === null ? null : instantOf(detail.slot.scheduledAt),
    local: (detail.slot?.adjustedLocal ?? null) as string | null,
    calendar: detail.slot?.basis.calendarId ?? null,
    version: detail.slot?.basis.calendarVersionId ?? null,
    revision: detail.definitionRevision,
    work: treeOf(work),
    where: whereOf(detail.executionWhere),
    events: detail.events.map(event => ({ ...event, at: instantOf(event.at) })),
    notices: detail.notices
      .filter(sayableInV3)
      .map(notice => ({ ...notice, at: instantOf(notice.at) })),
    ...(detail.deliveries === undefined ? {} : { deliveries: detail.deliveries.map(deliveryOf) }),
  } as const
}
