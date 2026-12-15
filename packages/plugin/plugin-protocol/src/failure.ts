// What went wrong at one moment in one member, kept so the tenant's own agent can read it back instead of "unknown".
export type FailureMoment = 'load' | 'call' | 'return' | 'draw' | 'event' | 'port'

export type Failure = Readonly<{
  member: Readonly<{ point: string; key: string; id: string }>
  version: string
  moment: FailureMoment
  when: string
  says: string
}>

export const FAILURE_SAYS_LIMIT = 240
export const FAILURES_KEPT = 20

export function failureSays(says: string): string {
  const one = says.replace(/\s+/gu, ' ').trim()
  return one.length <= FAILURE_SAYS_LIMIT ? one : `${one.slice(0, FAILURE_SAYS_LIMIT - 1)}…`
}

/** The newest first, at most twenty: a reader sees what just happened, not a log that grows without end. */
export function recentFailures(kept: readonly Failure[], added?: Failure): readonly Failure[] {
  const all = added === undefined ? [...kept] : [added, ...kept]
  return all.slice(0, FAILURES_KEPT)
}
