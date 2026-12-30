import type {
  ScheduleCandidate,
  ScheduleDeliveryItem,
  ScheduleId,
  ScheduleInstant,
  ScheduleJobId,
  ScheduleNoticeEvent,
  ScheduleOwner,
  ScheduleReceiptId,
  ScheduleRevisionView,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import type { ScheduleRecord } from '../management/types.ts'
import type { Admission, AdmissionFacts } from './admission.ts'
import type { JobEvent, JobFacts } from './job.ts'
import type { DispatchDelivery } from './deliveries.ts'
import type { DispatchNotice, NoticeFacts } from './notices.ts'

export type WatchCause = 'enabled' | 'resumed' | 'recovered' | 'takeover'

export type DispatchBlock = Readonly<{
  kind: 'blocked' | 'terminal'
  reasons: readonly string[]
  since: ScheduleInstant
}>

/** The dispatch state of one schedule: how far it is disposed, what is due next, and since when it is watched. */
export type DispatchState = Readonly<{
  revision: number
  watchedFrom: ScheduleInstant
  watchedCause: WatchCause
  disposedThrough: ScheduleInstant | null
  next: ScheduleCandidate | null
  block: DispatchBlock | null
  /** Missed slots a classification chose to accept, earliest first; each is admitted like a due one. */
  selected: readonly ScheduleCandidate[]
  /** A missed stretch counted over several rounds: none of it is caught up, and nothing new is accepted until it ends. */
  counting: Readonly<{ through: ScheduleInstant; cause: string }> | null
}>

export type DispatchSchedule = Readonly<{
  record: ScheduleRecord
  state: DispatchState | null
  latest: ScheduleRevisionView | null
  unfinishedJobs: number
}>

export type DispatchJob = Readonly<{
  jobId: ScheduleJobId
  scheduleId: ScheduleId | null
  slotAt: ScheduleInstant | null
  acceptedAt: ScheduleInstant
  work: ScheduleWork | null
  facts: JobFacts
  revision: number
  quietBefore: boolean
}>

export type DispatchPending = Readonly<{
  stale: readonly DispatchSchedule[]
  due: readonly DispatchSchedule[]
  active: boolean
  watch: Readonly<{ beatAt: ScheduleInstant; watchFrom: ScheduleInstant }> | null
  earliest: ScheduleInstant | null
  jobs: readonly DispatchJob[]
  notices: readonly DispatchNotice[]
  deliveries: readonly DispatchDelivery[]
}>

/** What a commit takes from outside the lock: facts no transaction can read, prepared before it. */
export type AdmissionPrepared = Pick<
  AdmissionFacts,
  'hasNext' | 'missingCarriers' | 'reminderClosed' | 'standing'
>

export type DispatchCommand =
  | Readonly<{ kind: 'beat'; owner: ScheduleOwner; at: ScheduleInstant; gapMs: number }>
  | Readonly<{
      kind: 'refresh'
      owner: ScheduleOwner
      scheduleId: ScheduleId
      revision: number
      state: DispatchState | null
      at: ScheduleInstant
    }>
  | Readonly<{
      kind: 'direct'
      owner: ScheduleOwner
      jobId: ScheduleJobId
      work: ScheduleWork
      at: ScheduleInstant
      by: 'human' | 'agent' | 'system'
    }>
  | Readonly<{
      kind: 'step'
      owner: ScheduleOwner
      jobId: ScheduleJobId
      revision: number
      event: JobEvent
      next: JobFacts
      at: ScheduleInstant
      operation?: string
    }>
  | Readonly<{
      kind: 'notice'
      owner: ScheduleOwner
      jobId: ScheduleJobId
      event: ScheduleNoticeEvent
      from: NoticeFacts
      next: NoticeFacts
      at: ScheduleInstant
    }>
  | Readonly<{
      kind: 'delivery'
      owner: ScheduleOwner
      jobId: ScheduleJobId
      item: ScheduleDeliveryItem
      from: NoticeFacts
      next: NoticeFacts
      at: ScheduleInstant
    }>
  | Readonly<{
      kind: 'classify'
      owner: ScheduleOwner
      scheduleId: ScheduleId
      revision: number
      /** The stretch is (from, through): from is how far the schedule was disposed, through is its watch start. */
      from: ScheduleInstant | null
      through: ScheduleInstant
      cause: string
      reason: string
      /** The slots of the stretch counted this round (null: not counted one by one), and those chosen to accept. */
      counted: readonly ScheduleCandidate[] | null
      selected: readonly ScheduleCandidate[]
      more: boolean
      next: ScheduleCandidate | null
      exhausts: boolean
      holding: ScheduleRecord['quota']
      at: ScheduleInstant
    }>
  | Readonly<{
      kind: 'admit'
      owner: ScheduleOwner
      scheduleId: ScheduleId
      revision: number
      slot: ScheduleCandidate
      next: ScheduleCandidate | null
      prepared: AdmissionPrepared
      decision: Admission
      holding: ScheduleRecord['quota']
      receiptId: ScheduleReceiptId
      jobId: ScheduleJobId
      at: ScheduleInstant
    }>

/** The store did nothing; `retryable`: the same command may be taken later. */
export type DispatchStoreUnavailable = Readonly<{
  kind: 'unavailable'
  retryable: boolean
  reason: string
}>
export type DispatchCommitResult =
  | Readonly<{ kind: 'committed'; replayed: boolean }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'unknown' }>
  | DispatchStoreUnavailable

export interface DispatchStore {
  pending(
    now: ScheduleInstant,
    limit: number,
  ): Promise<Readonly<{ kind: 'ok'; value: DispatchPending }> | Readonly<{ kind: 'unavailable' }>>
  commit(command: DispatchCommand): Promise<DispatchCommitResult>
  job(
    jobId: ScheduleJobId,
  ): Promise<Readonly<{ kind: 'ok'; value: DispatchJob | null }> | DispatchStoreUnavailable>
}
