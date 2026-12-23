import type { AgentExecutionId, InputBatchId, InputId } from '@omne-harness/agent-contract'
import { batchRangeOf } from '../testing/journal-values.ts'
import { heldBatchOf, type ExecutionView } from './view.ts'

// Which inputs a taken batch covers, and which inputs are still open: those of the batch the
// execution holds and after it.

export type Range = Readonly<{ from: number; to: number }>
export type Batch = Readonly<{ id: InputBatchId; ordered: readonly InputId[] }>

/** The places a batch covers, which its id names: some of their inputs may have been passed over. */
export function takenRange(
  execution: Readonly<{ id: AgentExecutionId; inputs: readonly unknown[] }>,
  batch: Batch,
): Range | undefined {
  const named = batchRangeOf(execution.id, batch.id)
  return named !== undefined && named.to <= execution.inputs.length ? named : undefined
}

/** The inputs a batch covers and does not name: Session had taken them back when the step took it. */
export function passedOver(
  execution: Readonly<{
    id: AgentExecutionId
    inputs: readonly (Readonly<{ id: InputId }> | undefined)[]
  }>,
  batch: Batch,
): readonly InputId[] {
  const range = takenRange(execution, batch)
  if (range === undefined) return []
  return execution.inputs
    .slice(range.from, range.to)
    .flatMap(input => (input === undefined || batch.ordered.includes(input.id) ? [] : [input.id]))
}

export function inputOpen(input: InputId, view: ExecutionView): boolean {
  const place = view.inputs.find(item => item.input === input)?.place
  const taken = heldBatchOf(view)
  if (place === undefined || taken === null) return true
  const step = view.steps.find(item => item.batch.id === taken)
  return step === undefined || place >= (batchRangeOf(view.execution, step.batch.id)?.from ?? 0)
}
