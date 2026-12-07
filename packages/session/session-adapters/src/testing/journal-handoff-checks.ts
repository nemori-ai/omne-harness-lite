import { canonical } from './canonical.ts'
import {
  acceptanceIn,
  type AcceptedInput,
  type DurableEvidence,
  type Failure,
  type HandoffReference,
  type InputId,
  type OriginalInputAcceptance,
} from '@omne-harness/agent-contract'
import type { HandoffRecord, MemoryExecution } from './journal.ts'
import { closedHandoffRecord, closedInput, inputRecord } from './journal-records.ts'
import type { ExecutionView } from '../journal/index.ts'
type Execution = MemoryExecution

// Handoff and custody checks of the memory Journal that read none of its state.

export const invalid = (field: string, reason: string): Failure => ({
  kind: 'invalid',
  field,
  reason,
})

export function copy<T>(value: T): T {
  return structuredClone(value)
}

export function sameEvidence(left: DurableEvidence | null, right: DurableEvidence | null): boolean {
  if (left === null || right === null) return left === right
  return (
    left.owner === right.owner &&
    left.record === right.record &&
    left.revision === right.revision &&
    left.digest === right.digest
  )
}

export function sameValue(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}

export function handoffRecord(
  execution: Execution,
  reference: HandoffReference,
): HandoffRecord | undefined {
  return execution.handoffs.find(record => sameValue(record.handoff, reference))
}

export function undetermined(record: HandoffRecord): boolean {
  return record.history.kind === 'pending'
}

// A handoff of the execution: the open record, else the closed item read back by its reference.
export function heldHandoff(
  table: Parameters<typeof closedHandoffRecord>[0],
  execution: Execution,
  reference: HandoffReference,
): HandoffRecord | undefined {
  return handoffRecord(execution, reference) ?? closedHandoffRecord(table, execution, reference)
}

// An accepted input by its id: the one the record holds, else the closed item. A write that
// recognizes the input must know it, so it reads the closed item back; another one peeks.
export function acceptedInput(
  table: Parameters<typeof closedHandoffRecord>[0],
  execution: Execution,
  input: InputId,
  lineage: 'new-input' | 'recognize-input',
): Readonly<{ value: AcceptedInput; revision: number }> | undefined {
  const held = execution.inputs.find(item => (item as AcceptedInput | undefined)?.id === input)
  if (held === undefined) {
    const closed = closedInput(table, execution.id, input, lineage === 'recognize-input')
    return closed && { value: inputRecord(closed, table.blobs), revision: closed.revision }
  }
  const revision = execution.inputRevisions.get(input)
  if (revision === undefined)
    throw new Error('session Journal defect: an accepted input has no revision')
  return { value: held, revision }
}

// The acceptance of one input by its identity: the handoff of its entry, open or closed.
export function inputAcceptanceOf(
  table: Parameters<typeof closedHandoffRecord>[0],
  execution: Execution,
  view: Pick<ExecutionView, 'inputs'>,
  input: InputId,
): OriginalInputAcceptance | null {
  const held = view.inputs.find(item => item.input === input)
  const entry = (held ?? closedInput(table, execution.id, input, true))?.entry
  if (entry === undefined) return null
  const record = heldHandoff(table, execution, {
    kind: 'input',
    execution: execution.id,
    entry,
    input,
  })
  return acceptanceIn(record === undefined ? [] : [record], input)
}
