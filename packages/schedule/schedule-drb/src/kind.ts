import {
  NO_CONTRIBUTION,
  settledOnWake,
  watchedBySubject,
  type Asker,
  type Availability,
  type Json,
  type OperationSpec,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import type { ScheduleView } from '@omne-harness/schedule-contract'

export const SCHEDULE_KIND = 'schedule'
const JOBS_SOURCE = 'schedule.jobs'

export type ScheduleLook =
  | Readonly<{ kind: 'read'; view: ScheduleView | null }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the kind asks of schedule: the schedule of this id as the asker reads it now, or null when it sees none. */
export type ScheduleMemberPorts = Readonly<{
  view(asker: Asker, schedule: string): Promise<ScheduleLook>
  /** The event types of the source `schedule.jobs`: a schedule is subscribed to by them. */
  events?: readonly string[]
}>

type Look =
  | Readonly<{ state: 'found'; view: ScheduleView }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

type JsonObject = { readonly [key: string]: Json }

const NOT_FOUND = 'no schedule of this id, or you may not see it'
const WRITTEN = 'a schedule by its id, no scope: {"kind":"schedule","identity":"<schedule id>"}'
const ENDED = new Set<ScheduleView['control']>(['stopped', 'exhausted', 'discarded', 'superseded'])

async function lookAt(ports: ScheduleMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  if (ref.scope !== undefined) return { state: 'not-found' }
  const look = await ports.view(asker, ref.identity).catch(
    (error: unknown) =>
      ({
        kind: 'unavailable',
        reason: `schedule could not be asked: ${error instanceof Error ? error.message : 'it threw'}`,
      }) as const,
  )
  if (look.kind === 'unavailable') return { state: 'basis-unavailable', reason: look.reason }
  return look.view === null ? { state: 'not-found' } : { state: 'found', view: look.view }
}

/** A throw is how the protocol hears that a question whose answer has no such state could not be answered. */
function seen(look: Look): ScheduleView | null {
  if (look.state === 'basis-unavailable') throw new Error(look.reason)
  return look.state === 'found' ? look.view : null
}

/** In use, paused, blocked with its reasons, or ended: a draft waits to be promoted. */
function availabilityOf(view: ScheduleView): Availability {
  const reasons = view.standing.reasons.join(', ')
  if (ENDED.has(view.control) || view.standing.kind === 'terminallyInvalidated')
    return { state: 'unavailable', reason: `the schedule has ended (${reasons || view.control})` }
  if (view.control === 'draft')
    return { state: 'missing', condition: 'the schedule is a draft', next: 'promote it' }
  if (view.control === 'paused')
    return { state: 'missing', condition: 'the schedule is paused', next: 'resume it' }
  if (view.standing.kind === 'blocked')
    return { state: 'unavailable', reason: `the schedule is blocked: ${reasons}` }
  return { state: 'ready' }
}

const asObject = (input: Json): JsonObject | null =>
  input !== null && typeof input === 'object' && !Array.isArray(input)
    ? (input as JsonObject)
    : null

/** The fields the member fixes are filled in; a caller who gives one of them another value leaves the member. */
function binding(fixed: JsonObject): OperationSpec['bind'] {
  return input => {
    const given = asObject(input ?? {})
    if (given === null) return { ok: false, reason: 'the input is not an object of parameters' }
    for (const [field, value] of Object.entries(fixed))
      if (given[field] !== undefined && JSON.stringify(given[field]) !== JSON.stringify(value))
        return { ok: false, reason: `this member fixes ${field}; the value given leaves it` }
    return { ok: true, arguments: { ...given, ...fixed } }
  }
}

const NO_PARAMETERS = { type: 'object', properties: {} }
const WITH_REASON = { type: 'object', properties: { reason: { type: 'string' } } }

function operationsOf(view: ScheduleView): OperationSpec[] {
  const schedule = view.scheduleId as string
  const revision = view.revision
  const { purpose } = view.definition
  const operations: OperationSpec[] = []
  if (purpose.kind === 'execution')
    operations.push({
      name: 'run',
      summary: 'Run the work of this schedule once now, apart from its times.',
      parameters: NO_PARAMETERS,
      target: { tool: 'Jobs', command: 'start' },
      bind: binding({ work: purpose.work as unknown as Json }),
      effect: 'external',
    })
  for (const [name, summary] of [
    ['pause', 'Pause this schedule.'],
    ['resume', 'Resume this schedule.'],
  ] as const)
    operations.push({
      name,
      summary,
      parameters: WITH_REASON,
      target: { tool: 'Schedules', command: name },
      bind: binding({ schedule, revision }),
      effect: 'internal',
    })
  operations.push({
    name: 'show',
    summary: 'Read this schedule: its state, the next time and how its last Jobs went.',
    parameters: NO_PARAMETERS,
    target: { tool: 'Schedules', command: 'show' },
    bind: binding({ schedule }),
    effect: 'internal',
  })
  return operations
}

/** The DRB resource kind `schedule`: one schedule of the asker's owner. */
export function createScheduleKind(ports: ScheduleMemberPorts): ResourceKind {
  const kind: ResourceKind = {
    title: '日程的安排',
    reference: WRITTEN,
    async resolve(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state !== 'found') return look
      const { label } = look.view.definition
      return { state: 'found', title: label, describe: `安排 ${label}` }
    },
    async availability(ref, asker) {
      const look = await lookAt(ports, ref, asker)
      if (look.state === 'found') return availabilityOf(look.view)
      return look.state === 'not-found' ? { state: 'unavailable', reason: NOT_FOUND } : look
    },
    async operations(ref, _role, asker) {
      const view = seen(await lookAt(ports, ref, asker))
      return view === null
        ? { state: 'unsupported', reason: NOT_FOUND }
        : { state: 'supported', value: operationsOf(view) }
    },
    async changes(ref, asker) {
      const view = seen(await lookAt(ports, ref, asker))
      return view === null
        ? { state: 'unsupported', reason: NOT_FOUND }
        : watchedBySubject(JOBS_SOURCE, ports.events, view.scheduleId)
    },
    contributes: async () => NO_CONTRIBUTION,
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(await kind.availability(ref, asker))
        : { state: 'done' }
    },
  }
  return kind
}
