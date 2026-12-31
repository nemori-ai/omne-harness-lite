import type { ScheduleJobId, ScheduleWork } from '@omne-harness/schedule-contract'
import { workAcceptance } from './carriers.ts'
import { advanceJob, type JobFacts } from './job.ts'
import { iso, type DispatcherPorts } from './prepare.ts'
import { directJobId } from './refs.ts'
import type { DispatchStoreUnavailable } from './types.ts'

export type CancelAnswer =
  | Readonly<{ kind: 'changed' | 'unchanged'; facts: JobFacts }>
  | Readonly<{ kind: 'absent' | 'unknown' | 'contended' }>
  | DispatchStoreUnavailable
export type DirectAnswer =
  | Readonly<{ kind: 'started'; jobId: ScheduleJobId; replayed: boolean }>
  | Readonly<{ kind: 'unknown' | 'conflict'; jobId: ScheduleJobId }>
  | Readonly<{ kind: 'refused'; jobId: ScheduleJobId; reason: string }>
  | (DispatchStoreUnavailable & Readonly<{ jobId: ScheduleJobId }>)

type JobCommandPorts = Pick<DispatcherPorts, 'owner' | 'executor' | 'store' | 'time'> &
  Readonly<{ wake(): void }>

/** The two commands on one Job. Each commit that may have landed wakes the dispatcher. */
export function createJobCommands({ owner, executor, store, time, wake }: JobCommandPorts) {
  /** Cancels one Job: before its start it never starts; once started a stop is asked; a concluded Job keeps its outcome. */
  async function cancel(jobId: ScheduleJobId, operation?: string): Promise<CancelAnswer> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const read = await store.job(jobId)
      if (read.kind === 'unavailable') return read
      if (read.value === null) return { kind: 'absent' }
      const job = read.value
      const step = advanceJob(job.facts, { kind: 'cancel' })
      if (step.kind !== 'move') return { kind: 'unchanged', facts: job.facts }
      const result = await store.commit({
        kind: 'step',
        owner: owner,
        jobId,
        revision: job.revision,
        event: { kind: 'cancel' },
        next: step.next,
        at: iso(time.now()),
        ...(operation === undefined ? {} : { operation }),
      })
      if (result.kind === 'unavailable') return result
      if (result.kind !== 'stale') wake()
      if (result.kind === 'committed') return { kind: 'changed', facts: step.next }
      if (result.kind === 'unknown') return { kind: 'unknown' }
    }
    // Every try answered stale: nothing was written, and the caller may ask again.
    return { kind: 'contended' }
  }

  /** Starts a Job outside any schedule: no slot, no count; the same key answers the same Job. */
  async function startDirect(
    work: ScheduleWork,
    key: string,
    by: 'human' | 'agent' | 'system' = 'system',
  ): Promise<DirectAnswer> {
    const jobId = directJobId(owner, key)
    const taken = await workAcceptance(executor(work), work, owner)
    if (taken.kind === 'refused') return { kind: 'refused', jobId, reason: taken.reason }
    if (taken.kind === 'unknown') return { kind: 'unknown', jobId }
    const result = await store.commit({
      kind: 'direct',
      owner: owner,
      jobId,
      work,
      at: iso(time.now()),
      by,
    })
    if (result.kind === 'unavailable') return { ...result, jobId }
    wake()
    if (result.kind === 'committed') return { kind: 'started', jobId, replayed: result.replayed }
    return { kind: result.kind === 'stale' ? 'conflict' : 'unknown', jobId }
  }

  return { cancel, startDirect }
}
