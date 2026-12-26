import { ABORTED, unlessAborted } from '@omne-harness/time-source'

/** What the work comes to, or `gone` once the signal aborts; nothing of either stays with the signal. */
export async function orElse<T, G>(work: Promise<T>, signal: AbortSignal, gone: G): Promise<T | G> {
  const answer = await unlessAborted(work, signal)
  return answer === ABORTED ? gone : answer
}
