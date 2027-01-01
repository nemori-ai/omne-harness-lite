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

/** `lasting`: the side that failed says no wait changes it, though Session has only `unavailable` to name it by. */
export type Unanswered = Readonly<{ failure: SessionFailure; lasting?: true }>
export type Answered<T> = Outcome<T, SessionFailure> | Unanswered

export const lasting = (failure: SessionFailure): Unanswered => ({ failure, lasting: true })

export function transient(failure: SessionFailure): boolean {
  return (
    failure.kind === 'unavailable' ||
    failure.kind === 'changed' ||
    failure.kind === 'commit-unknown'
  )
}

const comesAgain = (answer: Answered<unknown>): answer is Readonly<{ failure: SessionFailure }> =>
  'failure' in answer && !('lasting' in answer) && transient(answer.failure)

/** What a round wrote; nothing of it when it found all written. */
type Wrote = Readonly<{ committed: boolean | number }>

type Rounds<T extends Wrote> = Readonly<{
  policy: InterpretationRetry
  stopping: AbortSignal
  also: readonly Wake[]
  /** Must not reject; `null` when there is nothing to read or say. */
  work(target: PublishedTarget): Promise<Answered<T> | null>
  ended(target: PublishedTarget, answer: Answered<T>): void
  waits(target: PublishedTarget, failure: SessionFailure, next: Retry): void
  /** Tells the other side to read again. A round that commits tells by itself; this is for a commit that stood though its outcome was unknown. */
  wake(target: PublishedTarget): void
}>

type Waiting = Readonly<{ wait: AbortController; unknown: boolean }>

// A wait leaves the queue of the session free; an execution has one at a time, a notice that fails meanwhile leaves the retry to it, and one that is answered ends it.
export function subscribeRetried<T extends Wrote>(ctx: Context, rounds: Rounds<T>): void {
  const { policy, stopping } = rounds
  const retrying = new Map<string, Waiting>()
  const attempt = async (target: PublishedTarget, retry: Retry | null): Promise<void> => {
    const answer = await rounds.work(target)
    const key = JSON.stringify([target.session, target.execution])
    const before = retrying.get(key)
    if (answer === null || stopping.aborted || !comesAgain(answer)) {
      before?.wait.abort()
      retrying.delete(key)
      if (answer === null) return
      if ('ok' in answer && before?.unknown === true && !answer.ok.committed) rounds.wake(target)
      rounds.ended(target, answer)
      return
    }
    const unknown = before?.unknown === true || answer.failure.kind === 'commit-unknown'
    if (retry === null && before !== undefined) {
      retrying.set(key, { ...before, unknown })
      return
    }
    const wait = new AbortController()
    retrying.set(key, { wait, unknown })
    const next = nextRetry(policy, retry)
    rounds.waits(target, answer.failure, next)
    const again = async () => {
      if (!wait.signal.aborted) await attempt(target, next)
    }
    void delay(next.wait, undefined, { signal: AbortSignal.any([stopping, wait.signal]) }).then(
      () => enqueue(target, again),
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
