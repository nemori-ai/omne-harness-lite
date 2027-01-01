import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { Outcome } from '@omne-harness/operation-result'
import type { SessionFailure } from '@omne-harness/session-contract'
import { subscribePublished, type PublishedTarget, type Wake } from './published-queue.ts'

export type InterpretationRetry = Readonly<{
  initialMs: number
  multiplier: number
  maxMs: number
}>

export const DEFAULT_INTERPRETATION_RETRY: InterpretationRetry = Object.freeze({
  initialMs: 50,
  multiplier: 2,
  maxMs: 5000,
})

export type Retry = Readonly<{ wait: number; calls: number }>

export function nextRetry(policy: InterpretationRetry, retry: Retry | null): Retry {
  if (retry === null) return { wait: policy.initialMs, calls: 1 }
  return { wait: Math.min(retry.wait * policy.multiplier, policy.maxMs), calls: retry.calls + 1 }
}

/**
 * What one reading of an execution came to. `lasting`: the side that produced the failure says that
 * no wait changes it, though Session names it `unavailable`.
 */
export type Answered<T> =
  | Outcome<T, SessionFailure>
  | Readonly<{ failure: SessionFailure; lasting: true }>

export const lasting = (
  failure: SessionFailure,
): Readonly<{ failure: SessionFailure; lasting: true }> => ({
  failure,
  lasting: true,
})

export function transient(failure: SessionFailure): boolean {
  return (
    failure.kind === 'unavailable' ||
    failure.kind === 'changed' ||
    failure.kind === 'commit-unknown'
  )
}

const comesAgain = (answer: Answered<unknown>): answer is Readonly<{ failure: SessionFailure }> =>
  'failure' in answer && !('lasting' in answer) && transient(answer.failure)

type Rounds<T> = Readonly<{
  policy: InterpretationRetry
  /** Aborts when the plugin stops: no wait outlives it, and nothing is read after it. */
  stopping: AbortSignal
  also: readonly Wake[]
  /** Answers its own failures and must not reject; `null` when there is nothing to read or say. */
  work(target: PublishedTarget): Promise<Answered<T> | null>
  ended(target: PublishedTarget, answer: Answered<T>): void
  waits(target: PublishedTarget, failure: SessionFailure, next: Retry): void
}>

/**
 * Reads an execution on each notice, and again after a transient failure until it is answered: the
 * waits grow, have no last one, and leave the queue of the session free. One execution has one
 * retry waiting; a notice that fails while it waits leaves the retry to it.
 */
export function subscribeRetried<T>(ctx: Context, rounds: Rounds<T>): void {
  const { policy, stopping } = rounds
  const retrying = new Set<string>()
  const attempt = async (target: PublishedTarget, retry: Retry | null): Promise<void> => {
    const answer = await rounds.work(target)
    const key = JSON.stringify([target.session, target.execution])
    if (answer === null || stopping.aborted || !comesAgain(answer)) {
      if (retry !== null) retrying.delete(key)
      if (answer !== null) rounds.ended(target, answer)
      return
    }
    if (retry === null && retrying.has(key)) return
    retrying.add(key)
    const next = nextRetry(policy, retry)
    rounds.waits(target, answer.failure, next)
    void delay(next.wait, undefined, { signal: stopping }).then(
      () => enqueue(target, () => attempt(target, next)),
      () => undefined,
    )
  }
  const enqueue = subscribePublished(
    ctx,
    () => stopping.aborted,
    target => attempt(target, null),
    rounds.also,
  )
}
