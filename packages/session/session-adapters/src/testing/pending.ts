import type { PendingCall } from '@omne-harness/agent-contract'
import { checkpointCalls } from '../journal/decide.ts'
import type { ExecutionCommon, ExecutionProgress } from './journal.ts'
export function pendingCalls(
  execution: Pick<ExecutionCommon, 'effects'> & ExecutionProgress,
): PendingCall[] {
  return [
    ...(execution.loop === null ? checkpointCalls(execution.checkpoint) : []),
    ...execution.effects.map(effect => effect.pending),
  ]
}
