import type { InputId } from './identity.ts'
import type { ExecutionHandoff, OriginalInputAcceptance } from './journal.ts'

type HandoffFacts = Pick<ExecutionHandoff, 'handoff' | 'request' | 'resolution' | 'history'>

/** The committed acceptance of one input among the records of an execution, open or closed. */
export function acceptanceIn(
  records: readonly HandoffFacts[],
  input: InputId,
): OriginalInputAcceptance | null {
  for (const { handoff, request, resolution, history } of records)
    if (
      handoff.kind === 'input' &&
      handoff.input === input &&
      request.kind === 'input' &&
      resolution?.kind === 'recorded' &&
      history.kind === 'committed'
    )
      return { entry: request.entry, handoff, outcome: resolution.outcome }
  return null
}
