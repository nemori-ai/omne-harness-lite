import type { CompactionFailure, CompactionOutcome } from '@omne-harness/agent-contract'
import type * as M from '@omne-harness/model-contract'
import { fail } from '@omne-harness/operation-result'
import { canonical } from './evidence.ts'

// A task is frozen at admission, so a refusal comes back the same on every turn and ends it.
// An outage, an unknown commit or a race can answer differently later, and stays pending.

export const unavailable = (dependency: string, diagnostic: string) =>
  fail<CompactionFailure>({ kind: 'unavailable', dependency, diagnostic })

export const refused = (field: string, reason: string) =>
  fail<CompactionFailure>({ kind: 'invalid', field, reason })

/** A Model answer, kept apart by whether asking again can change it. */
export function fromModel(failure: M.ModelFailure, dependency: string): CompactionFailure {
  switch (failure.kind) {
    case 'denied':
      return { kind: 'denied', action: failure.action }
    case 'invalid':
      return { kind: 'invalid', field: failure.field, reason: failure.reason }
    case 'unsupported':
      return { kind: 'invalid', field: failure.field, reason: 'unsupported' }
    case 'handoff-invalid':
      return { kind: 'invalid', field: 'handoff', reason: failure.reason }
    default:
      return { kind: 'unavailable', dependency, diagnostic: canonical(failure) }
  }
}

/** The outcome a refusal ends the task with; null when the failure may pass. */
export function refusalOutcome(
  failure: CompactionFailure,
): Exclude<CompactionOutcome, { kind: 'cancelled' }> | null {
  return failure.kind === 'denied' || failure.kind === 'invalid'
    ? { kind: 'failed', reason: 'execution-failed', diagnostic: canonical(failure) }
    : null
}
