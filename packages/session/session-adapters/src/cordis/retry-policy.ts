export type JournalInterpretationRetry = Readonly<{
  initialMs: number
  multiplier: number
  maxMs: number
}>

export const DEFAULT_JOURNAL_INTERPRETATION_RETRY: JournalInterpretationRetry = Object.freeze({
  initialMs: 50,
  multiplier: 2,
  maxMs: 5000,
})

export type Retry = Readonly<{ wait: number; calls: number }>

export function nextRetry(policy: JournalInterpretationRetry, retry: Retry | null): Retry {
  if (retry === null) return { wait: policy.initialMs, calls: 1 }
  return { wait: Math.min(retry.wait * policy.multiplier, policy.maxMs), calls: retry.calls + 1 }
}

export function transient(failure: Readonly<{ kind: string }>): boolean {
  return (
    failure.kind === 'unavailable' ||
    failure.kind === 'changed' ||
    failure.kind === 'commit-unknown'
  )
}
