import type { ScheduleJobId } from './history.ts'
import type { ScheduleId, ScheduleInstant, ScheduleJsonValue, ScheduleOwner } from './values.ts'
import type { ScheduleWork } from './work.ts'

/** What an executor is told about one Job: its identity and the work fixed at acceptance. */
export type ScheduleExecutorJob = Readonly<{
  owner: ScheduleOwner
  jobId: ScheduleJobId
  scheduleId: ScheduleId | null
  work: ScheduleWork
  /** The execution an earlier start made; null before any start. */
  executionRef: string | null
  acceptedAt: ScheduleInstant
}>

export type ScheduleExecutorUnknown = Readonly<{ kind: 'unknown'; reason: string }>

export type ScheduleExecutorCheck =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'unavailable' | 'unsupported'; reason: string }>
  | ScheduleExecutorUnknown

export type ScheduleExecutorAcceptance =
  | Readonly<{ kind: 'accepted' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | ScheduleExecutorUnknown

export type ScheduleExecutorStart =
  | Readonly<{ kind: 'started'; executionRef: string; running: boolean }>
  | Readonly<{ kind: 'notStarted'; recoverable: boolean; reason: string; busy?: true }>
  | ScheduleExecutorUnknown

export type ScheduleExecutorInspection =
  | Readonly<{ kind: 'taken' | 'running'; executionRef: string }>
  | Readonly<{
      kind: 'ended'
      report: 'succeeded' | 'failed' | 'stopped'
      result: boolean
      reason: string
    }>
  | Readonly<{ kind: 'notStarted'; recoverable: boolean; reason: string }>
  | ScheduleExecutorUnknown

export type ScheduleExecutorStop =
  | Readonly<{ kind: 'sent' | 'confirmed' }>
  | ScheduleExecutorUnknown

/** What an execution in a session left, read where it is kept: the definition adopted at the start, how the goal ended, what it delivered; the session the work began in, the position of that session's history to read it after, null when there is none to name (it began with the session, or cannot be read now); and the first run begun after it. */
export type ScheduleExecutionAccount = Readonly<{
  adopted: Readonly<{ name: string; version: string }> | null
  outcome: string | null
  deliverables: readonly string[]
  session: string
  since: string | null
  run: string | null
}>

/** One way of carrying out a Job's work. Asking it to start the same Job again answers the same execution; a recoverable `notStarted` with `busy` says the target has work of its own that will end, so the Job waits for it before it is blocked. `accepts` judges work before it is saved, for the owner it would be saved under; without it every work of the path stands. `describe` answers null when the account cannot be read now. */
export interface ScheduleJobExecutor {
  accepts?(work: ScheduleWork, owner: ScheduleOwner): Promise<ScheduleExecutorAcceptance>
  describe?(job: ScheduleExecutorJob): Promise<ScheduleExecutionAccount | null>
  check(job: ScheduleExecutorJob): Promise<ScheduleExecutorCheck>
  start(job: ScheduleExecutorJob): Promise<ScheduleExecutorStart>
  inspect(job: ScheduleExecutorJob): Promise<ScheduleExecutorInspection>
  requestStop(
    job: ScheduleExecutorJob,
    urgency: 'graceful' | 'forced',
  ): Promise<ScheduleExecutorStop>
}

/** A program a deployment registers for program work; it says whether it left a final result. */
export type ScheduleProgram = Readonly<{
  name: string
  run(
    input: ScheduleJsonValue,
    context: Readonly<{ signal: AbortSignal; jobId: string; principal: ScheduleOwner }>,
  ): Promise<Readonly<{ result: boolean }>>
}>

export type ScheduleWorkPath = 'program' | 'agent.new' | 'agent.existing'

/** What carries the results and notices of a Job: a publication, a return target, an archive, or the one that tells people. */
export type ScheduleResultCarrier = Readonly<{
  kind: 'publication' | 'return' | 'archive' | 'notification'
  ref: string | null
}>

export type ScheduleCarrierNeed =
  | Readonly<{ kind: 'executor'; ref: ScheduleWorkPath }>
  | Readonly<{ kind: 'program'; ref: string }>
  | Readonly<{ kind: 'aims'; ref: null }>
  | ScheduleResultCarrier
