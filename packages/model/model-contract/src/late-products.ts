// Where the products of a job that outlived its call stand: the deadline ended the call, the upstream goes on
// and bills what it finishes, so the job is followed until it ends or the following gives up.
import type { DispatchRecord } from './call-surface.ts'

/** The diagnostic a call ends with when its upstream job was still running at the deadline. */
export const JOB_DEADLINE_DIAGNOSTIC = 'job-deadline'

/** `none`: this dispatch has no job that outlived its call. `closed`: nothing is owed any more. */
export type LateProductsState = 'none' | 'following' | 'undelivered' | 'closed'

export function lateProductsOf(record: DispatchRecord): LateProductsState {
  const { terminal, job, late } = record
  if (job === undefined || terminal?.kind !== 'failed') return 'none'
  if (terminal.fault.diagnostic !== JOB_DEADLINE_DIAGNOSTIC) return 'none'
  if (late === undefined) return 'following'
  return late.products.length > 0 && !late.delivered ? 'undelivered' : 'closed'
}
