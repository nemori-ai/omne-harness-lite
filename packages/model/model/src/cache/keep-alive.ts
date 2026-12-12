/** Whether the entry a chain left upstream is read once more before it dies; the rules are those of `verification/models/keep-alive/KeepAlive.tla`. */
export type KeptEntry = Readonly<{
  /** The start of the last request that touched the entry: the real one, or a keep-alive after it. */
  touchedMs: number
  lifetimeMs: number
  sent: number
}>
export type KeepAlivePolicy = Readonly<{
  marginMs: number
  /** One that would go with less than this left is given up: late, it could find the entry dead and pay to write it. */
  spareMs: number
  most: number
}>
export type KeepAliveVerdict =
  | Readonly<{ kind: 'send' }>
  | Readonly<{ kind: 'stop'; why: 'not-last' | 'over' | 'spent' | 'late' }>

export const dueOf = (entry: KeptEntry, policy: KeepAlivePolicy): number | null =>
  entry.lifetimeMs > policy.marginMs ? entry.touchedMs + entry.lifetimeMs - policy.marginMs : null

export function judgeKeepAlive(
  input: Readonly<{
    now: number
    entry: KeptEntry
    policy: KeepAlivePolicy
    /** The request is still the last of its chain, and its session is open. */
    last: boolean
    /** Until when the caller wants the chain warm; null: no longer. */
    untilMs: number | null
  }>,
): KeepAliveVerdict {
  const { now, entry, policy, untilMs } = input
  const dies = entry.touchedMs + entry.lifetimeMs
  if (!input.last) return { kind: 'stop', why: 'not-last' }
  // Wanted no longer than the entry lives by itself: it needs no keep-alive. A wish that ended later than that ended past the death, which is late.
  if (untilMs === null || untilMs <= dies) return { kind: 'stop', why: 'over' }
  if (entry.sent >= policy.most) return { kind: 'stop', why: 'spent' }
  if (now + policy.spareMs >= dies) return { kind: 'stop', why: 'late' }
  return { kind: 'send' }
}

export const kept = (entry: KeptEntry, now: number): KeptEntry => ({
  ...entry,
  touchedMs: now,
  sent: entry.sent + 1,
})
