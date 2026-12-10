import { CHANGES_WHOLE, compactionVerdictOf, prefixChangeOf } from './compaction-verdict.js'
import type { AssemblyInput, AssemblyResult, RequestCandidate, FitVerdict } from './values.js'
export function assemblyOutcome(
  input: AssemblyInput<unknown>,
  candidate: Omit<RequestCandidate, 'verdict'>,
  verdict: FitVerdict,
  goals: Extract<AssemblyResult, { kind: 'needs-compaction' }>['goals'],
  reloadPercent: number | null,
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
    entered:
      input.compactionEntered === true ||
      (input.previous?.candidate === input.identity.candidate &&
        input.previous.enteredCompaction) ||
      input.transition !== null,
    overBudget: verdict.kind === 'needs-compaction',
    requested: input.compactionRequested === true && candidate.preparation.rows.length > 0,
    prefixChange: prefixChangeOf(coverage.prefixBreak, input.continuedEntry),
    reloadPercent,
  })
  if (judged.kind === 'cannot-fit' && verdict.kind === 'needs-compaction')
    return {
      kind: 'cannot-fit',
      reason: 'after-compaction',
      coverage,
      verdict,
      diagnostic: 'Request still exceeds a limit after compaction',
    }
  if (judged.kind === 'compact') {
    const kept = input.adopted?.layers
    const whole = CHANGES_WHOLE.includes(coverage.prefixBreak) && kept?.kind === 'read'
    return {
      kind: 'needs-compaction',
      calledFor: judged.source,
      candidate: { ...candidate, verdict },
      goals,
      ...(whole ? { continued: kept.layers } : {}),
    }
  }
  return {
    kind: input.beforeModelCall === null ? 'candidate-before-extension' : 'candidate-fixable',
    candidate: { ...candidate, verdict },
  }
}
