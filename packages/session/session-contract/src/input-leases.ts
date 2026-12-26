import type { InputId } from './identity.ts'
import type { RunTerminal, WorkSnapshot } from './values.ts'

/**
 * The inputs a session holds once its Run ended. A cancelled Run ends what it began with, taken or not: the person who stopped it does not
 * see it start over. What a Run that handed off took goes on with the work and does not come back.
 */
export function pendingAfterTerminal(
  { pending, unanswered = [] }: Pick<WorkSnapshot, 'pending' | 'unanswered'>,
  initial: readonly InputId[],
  outcome: RunTerminal['outcome'],
): readonly InputId[] {
  if (outcome === 'failed') return [...unanswered, ...pending]
  return outcome === 'cancelled' ? pending.filter(input => !initial.includes(input)) : pending
}
