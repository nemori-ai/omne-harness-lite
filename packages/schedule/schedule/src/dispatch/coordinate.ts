import type {
  ScheduleExecutorInspection,
  ScheduleExecutorJob,
  ScheduleExecutorStart,
  ScheduleExecutorStop,
  ScheduleInstant,
  ScheduleJobExecutor,
  ScheduleOwner,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import { advanceJob, type JobEvent, type JobFacts } from './job.ts'
import type { DispatchCommand, DispatchJob } from './types.ts'

export type CoordinationPorts = Readonly<{
  owner: ScheduleOwner
  executor(work: ScheduleWork): ScheduleJobExecutor | undefined
  commit(command: DispatchCommand): Promise<boolean>
  /** How long a Job waits for a busy target before it is blocked. */
  busyWaitMs: number
}>

type Asked = Readonly<{ at: ScheduleInstant; limitMs: number }>
const fromStart = (
  answer: Exclude<ScheduleExecutorStart, { kind: 'unknown' }>,
  asked: Asked,
): JobEvent => {
  if (answer.kind === 'started')
    return { kind: 'taken', executionRef: answer.executionRef, running: answer.running }
  const { recoverable, reason } = answer
  return answer.busy === true && recoverable
    ? { kind: 'notStarted', recoverable, reason, busy: asked }
    : { kind: 'notStarted', recoverable, reason }
}

const fromInspection = (
  answer: Exclude<ScheduleExecutorInspection, { kind: 'unknown' }>,
): JobEvent => {
  if (answer.kind === 'ended' || answer.kind === 'notStarted') return answer
  return { kind: 'taken', executionRef: answer.executionRef, running: answer.kind === 'running' }
}

const fromStop = (answer: ScheduleExecutorStop): JobEvent =>
  answer.kind === 'sent'
    ? { kind: 'stopSent' }
    : answer.kind === 'confirmed'
      ? { kind: 'stopConfirmed' }
      : { kind: 'stopUnknown' }

/** One round of one open Job: each known fact is a commit the lock re-derives; an unknown answer changes nothing. */
export async function coordinateJob(
  ports: CoordinationPorts,
  job: DispatchJob,
  at: ScheduleInstant,
): Promise<number> {
  let facts: JobFacts = job.facts
  let revision = job.revision
  let moved = 0
  const step = async (event: JobEvent): Promise<boolean> => {
    const result = advanceJob(facts, event)
    if (result.kind !== 'move') return false
    const command: DispatchCommand = {
      kind: 'step',
      owner: ports.owner,
      jobId: job.jobId,
      revision,
      event,
      next: result.next,
      at,
    }
    if (!(await ports.commit(command))) return false
    facts = result.next
    revision += 1
    moved += 1
    return true
  }
  if (job.quietBefore) await step({ kind: 'predecessorsQuiet' })
  const { work } = job
  if (work === null) return moved
  const executor = ports.executor(work)
  if (executor === undefined) return moved
  const target = (): ScheduleExecutorJob => ({
    owner: ports.owner,
    jobId: job.jobId,
    scheduleId: job.scheduleId,
    work,
    executionRef: facts.executionRef,
    acceptedAt: job.acceptedAt,
  })
  const asked = { at, limitMs: ports.busyWaitMs }
  const waitingSince = facts.state === 'waiting' ? facts.busySince : undefined
  if (facts.state === 'accepted' || facts.state === 'blocked' || waitingSince !== undefined) {
    // Blocked, or waiting under the limit, it only looks: a target that is not ready costs no commit a round.
    const looks =
      facts.state === 'blocked' ||
      (waitingSince !== undefined && Date.parse(at) - Date.parse(waitingSince) < asked.limitMs)
    if (looks && (await executor.check(target())).kind !== 'ready') return moved
    if (!(await step({ kind: 'startIntent' }))) return moved
    const started = await executor.start(target())
    if (started.kind !== 'unknown') await step(fromStart(started, asked))
  } else if (facts.state === 'startPending' || facts.state === 'running') {
    const toStop = facts.stopState === 'requested' || facts.stopState === 'unknown'
    if (toStop && facts.executionRef !== null)
      await step(fromStop(await executor.requestStop(target(), 'graceful')))
    const seen = await executor.inspect(target())
    if (seen.kind !== 'unknown') await step(fromInspection(seen))
  }
  // A start that ended where it began moved nothing on: the round does not go again for it.
  const before = job.facts
  const same =
    facts.state === before.state &&
    facts.stopState === before.stopState &&
    facts.executionRef === before.executionRef
  return same ? 0 : moved
}
