import { EMPTY_QUEUE, actingIn, giveTurn, type InstanceId } from '@omne-harness/workspace-contract'
import type { SourceStanding } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'

export const standingAt = (txn: WorkspaceTxn, source: InstanceId): SourceStanding =>
  txn.standing(source) ?? { source, queue: EMPTY_QUEUE, asks: [], undoings: [] }

/** 0: at once. A place that is kept is due at the end of its time, and where nobody waits nothing is. */
function dueOf({ queue }: SourceStanding): number | null {
  if (giveTurn(queue) !== queue || actingIn(queue)?.kind === 'undoing') return 0
  return queue.place === null ? null : (queue.place.untilMs ?? 0)
}

export const putStandingOf = (txn: WorkspaceTxn, standing: SourceStanding): void =>
  txn.putStanding(standing, dueOf(standing))
