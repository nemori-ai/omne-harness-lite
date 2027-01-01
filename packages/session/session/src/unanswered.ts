import type { DriveFailure, RunId, SessionFailure } from '@omne-harness/session-contract'
import type { Counts } from './counts.ts'
import type { SessionDiagnostic } from './diagnostics.ts'
import type { Lifecycle } from './lifecycle.ts'
import { sayOwed } from './repeats.ts'
import type { SessionRef } from './scheduling.ts'

/** A step that got no answer for a passing reason: what it does is still owed, and the next check asks again. */
export type NoAnswer = Readonly<{
  step: SessionDiagnostic['step']
  run: RunId | null
  failure: DriveFailure | SessionFailure
}>

/** Counts the checks of a session in a row that got no answer, and says it once when they reach the limit. */
export function createUnanswered(
  lifecycle: Lifecycle,
  limit: number,
  inRow: Counts,
): (ref: SessionRef, came: NoAnswer | null) => void {
  return (ref, came) => {
    if (came === null) return inRow.drop(ref)
    const made = inRow.more(ref).times
    const { step, run, failure } = came
    if (made === limit)
      sayOwed(lifecycle, ref, { step, run, detail: JSON.stringify(failure), failure })
  }
}
