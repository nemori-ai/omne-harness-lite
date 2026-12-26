import {
  EMPTY_QUEUE,
  actingIn,
  giveTurn,
  leaveQueue,
  type InstanceId,
} from '@omne-harness/workspace-contract'
import type { CopyRecord, SourceStanding } from '../copy-txn.ts'
import type { WorkspaceTxn } from '../txn.ts'

export const standingAt = (txn: WorkspaceTxn, source: InstanceId): SourceStanding =>
  txn.standing(source) ?? { source, queue: EMPTY_QUEUE, asks: [], undoings: [], over: [] }

/** 0: at once. A place that is kept is due at the end of its time, and where nobody waits nothing is. */
function dueOf({ queue, over }: SourceStanding): number | null {
  if (over.length > 0) return 0
  if (giveTurn(queue) !== queue || actingIn(queue)?.kind === 'undoing') return 0
  return queue.place === null ? null : (queue.place.untilMs ?? 0)
}

export const putStandingOf = (txn: WorkspaceTxn, standing: SourceStanding): void =>
  txn.putStanding(standing, dueOf(standing))

export function withoutCopy(
  standing: SourceStanding,
  { copy, workspace }: Pick<CopyRecord, 'copy' | 'workspace'>,
): SourceStanding {
  const ended = standing.asks.filter(ask => ask.copy === copy)
  return {
    ...standing,
    queue: leaveQueue(standing.queue, copy),
    asks: standing.asks.filter(ask => ask.copy !== copy),
    over: [...standing.over, ...ended.map(({ landing }) => ({ landing, workspace }))],
  }
}
