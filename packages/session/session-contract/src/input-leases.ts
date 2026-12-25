import type { InputId } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

/** The inputs a session holds once its Run ended. A Run that handed off leaves none: they go along with the work. */
export function pendingAfterTerminal(
  snapshot: Pick<WorkSnapshot, 'pending' | 'unanswered' | 'handedOffRun'>,
  outcome: RunTerminal['outcome'],
): readonly InputId[] {
  if (snapshot.handedOffRun !== undefined) return []
  return outcome === 'failed'
    ? [...(snapshot.unanswered ?? []), ...snapshot.pending]
    : snapshot.pending
}
