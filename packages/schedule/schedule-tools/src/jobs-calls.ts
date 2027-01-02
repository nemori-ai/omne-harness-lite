import {
  completeAgentWork,
  ScheduleWorkSchema,
  type ScheduleExecutionRow,
  type ScheduleJobDetail,
  type ScheduleJobSummary,
} from '@omne-harness/schedule-contract'
import type { BoundJobs, JobsFaces } from './port.ts'
import type { JobsArguments } from './jobs-protocol.ts'
import { fail, succeed } from '@omne-harness/operation-result'
import { unreadAt } from './protocol.ts'
import { unreadFailure } from './refusals.ts'
import { refused, silent, type Answer } from './text.ts'

type Of<K extends JobsArguments['command']> = Extract<JobsArguments, { command: K }>

const done = (command: string, value: unknown): Answer =>
  succeed(`done Jobs ${command}\n${JSON.stringify(value)}`)

function standing(job: ScheduleJobSummary) {
  const { body } = job
  const state = body.kind === 'execution' ? body.executionState : body.primaryOutcome
  const outcome = body.kind === 'execution' ? body.outcome : null
  return { job: job.jobId, state, outcome, stop: job.stopState, acceptedAt: job.acceptedAt }
}

function rowOf(row: ScheduleExecutionRow) {
  if (row.kind === 'direct')
    return { kind: 'direct', at: row.originalScheduledAt, ...standing(row.job) }
  if (row.kind === 'lapse')
    return {
      kind: 'missed',
      schedule: row.scheduleId,
      from: row.originalScheduledAt,
      through: row.through,
      cause: row.cause,
      reason: row.reason,
      count: row.count,
      caughtUp: row.selected,
    }
  return {
    kind: 'slot',
    schedule: row.scheduleId,
    at: row.originalScheduledAt,
    disposition: row.receipt?.disposition ?? null,
    reason: row.receipt?.reasonCode ?? null,
    ...(row.job === null ? {} : standing(row.job)),
  }
}

function detailOf(detail: ScheduleJobDetail) {
  return {
    ...standing(detail.job),
    schedule: detail.scheduleId,
    slot: detail.slot?.scheduledAt ?? null,
    work: detail.purpose.kind === 'execution' ? detail.purpose.work : null,
    reason: detail.reason,
    where: detail.executionWhere,
    steps: detail.events.map(event => `${event.seq} ${event.kind} ${event.at}`),
  }
}

const OF_THIS_SESSION = 20

/** One Job by its id; without an id, the Jobs the session of this call carries out or carried out. */
async function show({ params }: Of<'show'>, { jobs, context }: JobsFaces): Promise<Answer> {
  const called = { tool: 'Jobs', command: 'show', params } as const
  if (params.job !== undefined) {
    const found = await jobs.get(context, { jobId: params.job as never })
    return found.kind === 'error'
      ? refused(called, found.error)
      : done('show', detailOf(found.value))
  }
  const session = context.originatingSessionRef
  if (session === null)
    return fail({
      kind: 'invalid',
      problems: [
        {
          at: 'job',
          got: null,
          takes:
            'it is missing; without it show reads the Jobs of a session, and this call is in none',
        },
      ],
    })
  const found = await jobs.ofExecution(context, { executionRef: session, limit: OF_THIS_SESSION })
  return found.kind === 'error'
    ? refused(called, found.error)
    : done('show', { session, jobs: found.value.map(detailOf) })
}

async function list({ params }: Of<'list'>, { queries, context }: JobsFaces): Promise<Answer> {
  const page = await queries.executions(context, {
    scheduleId: params.schedule ?? null,
    from: null,
    to: null,
    cursor: params.after ?? null,
    limit: params.limit ?? 20,
  })
  if (page.kind === 'error') return refused({ tool: 'Jobs', command: 'list', params }, page.error)
  return done('list', { items: page.value.items.map(rowOf), next: page.value.nextCursor })
}

const STOP_UNSETTLED = (job: string): Answer =>
  fail({ kind: 'unknown', what: 'the Job was asked to stop', look: `Jobs show of job ${job}` })

async function cancel(
  { params }: Of<'cancel'>,
  { jobs, context }: JobsFaces,
  operationKey: string,
): Promise<Answer> {
  const answer = await jobs
    .cancel(context, { jobId: params.job, operationKey })
    .catch(() => undefined)
  if (answer === undefined) return STOP_UNSETTLED(params.job)
  if (answer.kind === 'error')
    return refused({ tool: 'Jobs', command: 'cancel', params }, answer.error)
  const { outcome, detail } = answer.value
  return outcome === 'unknown' || detail === null
    ? STOP_UNSETTLED(params.job)
    : done('cancel', { changed: outcome === 'committed', ...detailOf(detail) })
}

const START_UNSETTLED: Answer = fail({
  kind: 'unknown',
  what: 'the Job was started',
  look: 'Jobs list',
})

async function start(
  { params }: Of<'start'>,
  { jobs, context, defaults }: JobsFaces,
  operationKey: string,
): Promise<Answer> {
  const completed = completeAgentWork(params.work, await defaults(params.work))
  if (completed.kind === 'refused')
    return fail(unreadFailure(unreadAt('work', params.work, completed.reason)))
  if (completed.kind !== 'completed') return fail(unreadFailure(completed))
  const work = ScheduleWorkSchema.safeParse(completed.work)
  if (!work.success) return fail(unreadFailure(unreadAt('work', completed.work, work.error)))
  const answer = await jobs.start(context, { work: work.data, operationKey }).catch(() => undefined)
  if (answer === undefined) return START_UNSETTLED
  if (answer.kind === 'error')
    return refused({ tool: 'Jobs', command: 'start', params }, answer.error)
  const { outcome, detail } = answer.value
  return outcome === 'unknown' || detail === null
    ? START_UNSETTLED
    : done('start', detailOf(detail))
}

/** One call is one read or one write; a write whose end is not known is said to be so, never success. */
export async function runJobs(
  args: Exclude<JobsArguments, Of<'help'>>,
  faces: JobsFaces,
  bound: BoundJobs,
): Promise<Answer> {
  if (args.command === 'cancel') return cancel(args, faces, bound.operationKey('cancel'))
  if (args.command === 'start') return start(args, faces, bound.operationKey('start'))
  const read = args.command === 'list' ? list(args, faces) : show(args, faces)
  return read.catch(() => silent('Jobs'))
}
