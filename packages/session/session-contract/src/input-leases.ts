import type { InputId } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

/** What is still to be taken once a Run ended. A stop ends what the Run began with, taken or not: the person does not see it start over. What only rode along is not work to stop, and waits on. */
export function pendingAfterTerminal(
  {
    pending,
    unanswered = [],
    ridingInputs: riding = [],
  }: Pick<WorkSnapshot, 'pending' | 'unanswered' | 'ridingInputs'>,
  initial: readonly InputId[],
  outcome: RunTerminal['outcome'],
): readonly InputId[] {
  if (outcome === 'failed') return [...unanswered, ...pending]
  return outcome === 'cancelled'
    ? pending.filter(input => !initial.includes(input) || riding.includes(input))
    : pending
}
