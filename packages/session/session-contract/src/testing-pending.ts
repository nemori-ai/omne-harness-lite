import type { PendingReason } from './faces.ts'
import { judgeRunStart } from './judgments.ts'
import type { WorkSnapshot } from './values.ts'

export function pendingReasonsOf(snapshot: WorkSnapshot): readonly PendingReason[] {
  const reasons: PendingReason[] = []
  if (snapshot.tasks.some(task => task.kind === 'initialization')) reasons.push('initialization')
  if (snapshot.unresolved.length > 0) reasons.push('unresolved')
  if (snapshot.controls.some(control => control.state === 'propagating')) reasons.push('controls')
  if (snapshot.tasks.length > 0) reasons.push('tasks')
  if (judgeRunStart(snapshot, 'interactive').kind === 'eligible') reasons.push('inputs')
  if (snapshot.run.kind === 'active') reasons.push('run')
  else if (
    snapshot.lifecycle !== 'archived' &&
    snapshot.autoArchive?.kind === 'enabled' &&
    snapshot.resident !== true
  )
    reasons.push('idle-armed')
  if (snapshot.consumptions.some(item => item.results.some(result => result.release === 'pending')))
    reasons.push('release')
  return reasons
}
