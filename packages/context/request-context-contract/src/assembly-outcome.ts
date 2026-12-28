import { CHANGES_WHOLE, compactionVerdictOf } from './compaction-verdict.js'
import { previousModelOf } from './previous-model.js'
import type { AssemblyInput, AssemblyResult, RequestCandidate, FitVerdict } from './values.js'
/** This preparation went through a compaction already: the caller says so, the one before did, or it resumes over one. */
export const entered = (input: AssemblyInput<unknown>): boolean =>
  input.compactionEntered === true ||
  (input.previous?.candidate === input.identity.candidate && input.previous.enteredCompaction) ||
  input.transition !== null

/** The two layers of the call the request continues, for a summary request, where the beginning changes whole and they read. */
function continuedOf(input: AssemblyInput<unknown>, reason: string) {
  const kept = input.adopted?.layers
  return CHANGES_WHOLE.includes(reason) && kept?.kind === 'read' ? { continued: kept.layers } : {}
}

/** The model a summary request goes to in place of this one: that of the call before, where the model is what changed. */
function previousOf(input: AssemblyInput<unknown>, reason: string) {
  const previous = reason === 'model-changed' ? previousModelOf(input) : null
  return previous === null ? {} : { previousModel: previous }
}

export function assemblyOutcome(
  input: AssemblyInput<unknown>,
  candidate: Omit<RequestCandidate, 'verdict'>,
  verdict: FitVerdict,
  goals: Extract<AssemblyResult, { kind: 'needs-compaction' }>['goals'],
  beforeRewrite: boolean,
): AssemblyResult {
  const { coverage } = candidate
  if (verdict.kind === 'fixed-part-over-limit')
    return {
      kind: 'cannot-fit',
      reason: 'fixed-part-over-limit',
      coverage,
      verdict,
      diagnostic: 'Fixed request inputs exceed a known limit',
    }
  const judged = compactionVerdictOf({
    entered: entered(input),
    // Where nothing is to be asked, no request is too large: only a person's own wish calls for a compaction.
    overBudget: verdict.kind === 'needs-compaction' && input.asksNothing !== true,
    requested: input.compactionRequested === true && candidate.preparation.rows.length > 0,
    beforeRewrite,
  })
  if (judged.kind === 'cannot-fit')
    return {
      kind: 'cannot-fit',
      reason: 'after-compaction',
      coverage,
      verdict,
      diagnostic: 'Request still exceeds a limit after compaction',
    }
  if (judged.kind === 'compact')
    return {
      kind: 'needs-compaction',
      calledFor: judged.source,
      candidate: { ...candidate, verdict },
      goals,
      ...continuedOf(input, coverage.prefixBreak),
      ...previousOf(input, coverage.prefixBreak),
    }
  return {
    kind: input.beforeModelCall === null ? 'candidate-before-extension' : 'candidate-fixable',
    candidate: { ...candidate, verdict },
  }
}
