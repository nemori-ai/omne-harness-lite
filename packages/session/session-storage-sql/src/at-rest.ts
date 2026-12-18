import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { readCachedWork } from './work-cache.ts'
import { pendingReasons } from './worker/pending-reasons.ts'

/** Whether a session's work has ended: none of the reasons that put it in the pending index (an open run, a
 *  task, an unresolved call, a control on its way, an input to start a run, an armed auto-archive). */
export async function sessionAtRest(
  storage: SqlStorage,
  domain: DomainRef,
  session: string,
): Promise<boolean | 'unknown'> {
  if (domain.scope.kind !== 'tenant') return 'unknown'
  const read = await readCachedWork({ storage, domain, tenant: domain.scope.tenant, session })
  if (read.kind === 'absent') return true
  if (read.kind !== 'state') return 'unknown'
  return pendingReasons(read.snapshot).length === 0
}
