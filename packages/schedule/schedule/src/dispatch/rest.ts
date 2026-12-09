import type { DispatchPending } from './types.ts'

/** Nothing to watch and nothing owed: only a commit to the scope can give the dispatcher work again. */
export function atRest(pending: DispatchPending): boolean {
  const { stale, due, jobs, notices, deliveries } = pending
  return !pending.active && [stale, due, jobs, notices, deliveries].every(list => list.length === 0)
}
