import type { DriveFailure, RunId, SessionFailure } from '@omne-harness/session-contract'
import type { SessionDiagnostic } from './diagnostics.ts'
import type { Lifecycle } from './lifecycle.ts'
import { sayOwed } from './repeats.ts'
import { sessionKey, type SessionRef } from './scheduling.ts'

/** A step that got no answer for a passing reason: what it does is still owed, and the next check asks again. */
export type NoAnswer = Readonly<{
  step: SessionDiagnostic['step']
  run: RunId | null
  failure: DriveFailure | SessionFailure
}>

/** Counts the checks of a session in a row that got no answer, says it once when they reach the limit, and gives the count. */
export function createUnanswered(
  lifecycle: Lifecycle,
  limit: number,
): (ref: SessionRef, came: NoAnswer | null) => number {
  const inRow = new Map<string, number>()
  return (ref, came) => {
    const key = sessionKey(ref)
    if (came === null) {
      inRow.delete(key)
      return 0
    }
    const made = (inRow.get(key) ?? 0) + 1
    inRow.set(key, made)
    const { step, run, failure } = came
    if (made === limit)
      sayOwed(lifecycle, ref, { step, run, detail: JSON.stringify(failure), failure })
    return made
  }
}
