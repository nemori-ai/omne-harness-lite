import { decideRetry, type RetryPolicy } from '@omne-harness/retry'
import type { ReadRetry } from '@omne-harness/sdk/core'

/** When a read that the server could not answer now is asked again: the page's protocol clients and the reads the forwarding makes for the page follow this one policy. */
export const readRetryPolicy: RetryPolicy = {
  maxAttempts: 8,
  maxElapsedMs: 30_000,
  delaysMs: [250, 500, 1_000, 2_000, 4_000],
  jitter: 0.2,
}

export function readRetryDelayMs(failures: number, elapsedMs: number): number | null {
  const decision = decideRetry(readRetryPolicy, { failures, elapsedMs }, Math.random)
  return decision.kind === 'retry' ? decision.delayMs : null
}

/** The wait before the next ask; an abort ends it at once. */
function waitToAsk(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) return Promise.resolve()
  return new Promise(resolve => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

/** The policy with a plain timer, for a reader that has no connection of its own to watch. */
export const readRetry: ReadRetry = { delayMs: readRetryDelayMs, wait: waitToAsk }
