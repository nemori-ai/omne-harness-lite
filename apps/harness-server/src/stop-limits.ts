import {
  DEFAULT_DRAIN_DEADLINE_MS,
  DEFAULT_ROOT_DISPOSAL_DEADLINE_MS,
  DEFAULT_SHUTDOWN_DEADLINE_MS,
} from './local/operator-defaults.ts'

/** The deadlines a stop was given; one that was not given is the one the process takes by itself. */
export type StopDeadlines = Readonly<{
  shutdownDeadlineMs?: number
  drainDeadlineMs?: number
  rootDisposalDeadlineMs?: number
}>

/** For what a process does between its deadlines, and for its exit. */
const MARGIN_MS = 1_000

/** How long a child of the daemon may take to leave by the deadlines it goes by: killed sooner, it has not had the time
 *  it was given. Only a worker that serves has calls to drain, and the drain is not taken from the time of the stop. */
export const childStopLimitOf = (given: StopDeadlines, drains: boolean): number =>
  (drains ? (given.drainDeadlineMs ?? DEFAULT_DRAIN_DEADLINE_MS) : 0) +
  (given.shutdownDeadlineMs ?? DEFAULT_SHUTDOWN_DEADLINE_MS) +
  (given.rootDisposalDeadlineMs ?? DEFAULT_ROOT_DISPOSAL_DEADLINE_MS) +
  MARGIN_MS

/** The same of the whole `serve`: its workers leave together, and the storage service after them. */
export const serveStopLimitOf = (given: StopDeadlines): number =>
  childStopLimitOf(given, true) + childStopLimitOf(given, false) + MARGIN_MS

/** And of who keeps `serve` up, which kills it past its limit. */
export const superviseStopLimitOf = (given: StopDeadlines): number =>
  serveStopLimitOf(given) + MARGIN_MS
