// Where the products of a job that outlived its call stand: the deadline ended the call, the upstream goes on
// and bills what it finishes, so the job is followed until it ends or the following gives up.
import type { DispatchRecord } from './call-surface.ts'

/** The diagnostic a call ends with when its upstream job was still running at the deadline. */
export const JOB_DEADLINE_DIAGNOSTIC = 'job-deadline'

/** `none`: no job of this dispatch is followed after its call; a batch given up never is, its question went out again. */
export type LateProductsState = 'none' | 'following' | 'undelivered' | 'closed'

export function lateProductsOf(record: DispatchRecord): LateProductsState {
  const { terminal, job, late, batch } = record
  if (job === undefined || batch === true || terminal?.kind !== 'failed') return 'none'
  if (terminal.fault.diagnostic !== JOB_DEADLINE_DIAGNOSTIC) return 'none'
  if (late === undefined) return 'following'
  return late.products.length > 0 && !late.delivered ? 'undelivered' : 'closed'
}
