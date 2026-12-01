import type {
  ActionBatch,
  ActionId,
  NestedActionTarget,
  NestedActionVerdict,
  Passage,
} from '@omne-harness/agent-contract'
import { slotOf } from './tool-calls.ts'

/** One position a program asked about and has no answer for yet. The run does not keep it. */
export type NestedRequest = Readonly<{
  parent: ActionId
  ordinal: number
  target: NestedActionTarget
  withdrawn(): boolean
  answer(verdict: NestedActionVerdict): void
}>

export const concluded = (chain: Passage | null) =>
  chain !== null && (chain.progress.kind === 'resolved' || chain.progress.kind === 'applied')
    ? chain.progress.conclusion
    : null

/** AG-31: the one conclusion of a position, read from its chain; null while it has none. */
export function nestedVerdict(chain: Passage | null): NestedActionVerdict | null {
  const output = concluded(chain)?.output
  if (output === undefined) return null
  return output.kind === 'veto' ? { kind: 'denied', reason: output.reason } : { kind: 'allowed' }
}

/** AG-32: a nested action is judged only while its parent was sent and has no result yet. */
export function parentWaits(batch: ActionBatch, parent: ActionId): boolean {
  return (
    batch.actions.some(action => action.id === parent) &&
    slotOf(batch, parent)?.kind === 'dispatched'
  )
}
