const LAST_MS = 1000

/** A time limit less its last second, at most half of it: one part of a stop that uses all it is given then still
 *  leaves the parts after it time of their own. */
export const withoutLastSecond = (ms: number): number =>
  ms - Math.min(LAST_MS, Math.floor(Math.max(0, ms) / 2))
