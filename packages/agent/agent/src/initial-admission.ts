import type {
  AgentExecutionId,
  AgentOperationId,
  Failure,
  HandoffOutcome,
  InitialInputs,
  InputHandoff,
  OriginalInputAcceptance,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

/** The handoffs of the initial inputs, in their order. */
export function initialHandoffs(
  execution: AgentExecutionId,
  operation: AgentOperationId,
  initial: InitialInputs,
): Outcome<readonly InputHandoff[], Failure> {
  if (new Set(initial.map(input => input.id)).size !== initial.length)
    return fail({ kind: 'invalid', field: 'initial', reason: 'an input appears twice' })
  return succeed(
    initial.map(input => ({
      kind: 'input',
      reference: { kind: 'input', execution, entry: operation, input: input.id },
      entry: { kind: 'invoke', operation, execution, initial: input },
      source: { kind: 'external-input', input: input.id },
    })),
  )
}

export const acceptanceOf = (
  request: InputHandoff,
  outcome: HandoffOutcome,
): OriginalInputAcceptance => ({ entry: request.entry, handoff: request.reference, outcome })

export function rejectedInput(
  request: InputHandoff,
  decision: Extract<HandoffOutcome['decision'], { kind: 'rejected' }>,
): Failure {
  return {
    kind: 'invalid',
    field: 'value',
    reason: decision.reason,
    rejected: { input: request.source.input, evidence: decision.evidence },
  }
}

export const nonEmpty = <T>(list: readonly T[]): readonly [T, ...T[]] | null => {
  const [first, ...rest] = list
  return first === undefined ? null : [first, ...rest]
}
