import type { PendingCall } from '@omne-harness/agent-contract'
import { checkpointCalls } from '../journal/decide.ts'
import type { ExecutionCommon, ExecutionProgress } from './journal.ts'
export const referenceOf = (pending: PendingCall): string | null =>
  pending.kind === 'tool' && pending.association === 'associated' ? pending.reference : null

// A Tool call is associated anew each time Tool takes it under a reference its origin does not name.
export function newAssociation(prior: PendingCall, value: PendingCall): boolean {
  const reference = referenceOf(value)
  return reference !== null && prior.kind === 'tool' && referenceOf(prior) !== reference
}

export function pendingCalls(
  execution: Pick<ExecutionCommon, 'effects'> & ExecutionProgress,
): PendingCall[] {
  return [
    ...(execution.loop === null ? checkpointCalls(execution.checkpoint) : []),
    ...execution.effects.map(effect => effect.pending),
  ]
}
