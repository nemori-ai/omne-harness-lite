import type { InputId } from './identity.ts'
import { staysHere } from './intake.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

/** The inputs a session holds once its Run ended. A Run that handed off leaves only those that chose the loop here: the others go along with the work. */
export function pendingAfterTerminal(
  snapshot: Pick<WorkSnapshot, 'pending' | 'unanswered' | 'handedOffRun' | 'stayingInputs'>,
  outcome: RunTerminal['outcome'],
): readonly InputId[] {
  if (snapshot.handedOffRun !== undefined)
    return snapshot.pending.filter(input => staysHere(snapshot, input))
  return outcome === 'failed'
    ? [...(snapshot.unanswered ?? []), ...snapshot.pending]
    : snapshot.pending
}
