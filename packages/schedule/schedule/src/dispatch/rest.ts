import type { DispatchPending } from './types.ts'

const nothingOwed = ({ stale, due, jobs, notices, deliveries }: DispatchPending): boolean =>
  [stale, due, jobs, notices, deliveries].every(list => list.length === 0)

/** Nothing to watch and nothing owed: only a commit to the scope can give the dispatcher work again. */
export function atRest(pending: DispatchPending): boolean {
  return !pending.active && nothingOwed(pending)
}

/** Schedules to watch and nothing owed: all that time brings is the next heartbeat and the next due slot. */
export function onlyWatching(pending: DispatchPending): boolean {
  return pending.active && nothingOwed(pending)
}
