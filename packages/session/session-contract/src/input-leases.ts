import type { InputId } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

/** What is still to be taken once a Run ended. A stop ends what the Run began with, taken or not: the person does not see it start over. */
export function pendingAfterTerminal(
  { pending, unanswered = [] }: Pick<WorkSnapshot, 'pending' | 'unanswered'>,
  initial: readonly InputId[],
  outcome: RunTerminal['outcome'],
): readonly InputId[] {
  if (outcome === 'failed') return [...unanswered, ...pending]
  return outcome === 'cancelled' ? pending.filter(input => !initial.includes(input)) : pending
}
