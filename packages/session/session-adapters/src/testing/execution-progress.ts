import {
  foldLoopRecord,
  type Adoption,
  type AgentJournal,
  type CompactionState,
  type ExecutionMutation,
  type Failure,
  type InputBatch,
  type StepId,
  type LoopJournalCommit,
} from '@omne-harness/agent-contract'
import {
  cancellationDriveOf,
  judgeCompletion,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { BlobStore } from '../journal/decide.ts'
import { loadedLoopEntry } from '../journal/loop-entries.ts'
import { isLoopRecord, type ExecutionView } from '../journal/view.ts'
import type { ExecutionProgress, LoopProgress, MemoryExecution } from './journal.ts'

/** The task a compaction result is received for: the checkpoint's, or the one the loop record asked for and has not adopted. */
export function compactionTaskOf(
  execution: MemoryExecution,
): Pick<CompactionState, 'task' | 'consumption' | 'consumer'> | null {
  if (execution.loop === null) return execution.checkpoint.compaction
  return execution.loop.view.compactions.find(item => item.transition === null)?.task ?? null
}

export const stepOf = (execution: ExecutionProgress): StepId =>
  execution.loop === null ? execution.checkpoint.step : execution.loop.step

export const heldBatch = (execution: ExecutionProgress): InputBatch | null =>
  execution.loop === null ? execution.checkpoint.inputBatch : execution.loop.inputBatch

export const definitionOf = (execution: ExecutionProgress): Adoption =>
  execution.loop === null ? execution.checkpoint.definition : execution.loop.definition

/** The step a loop execution stands at: the take that brought its latest batch. */
export const loopStep = (call: number): StepId => `loop-take-${call}` as StepId

export type AskedEnd = Readonly<{
  conclusion: 'complete' | 'failed' | 'cancelled'
  control: string | null
}>

/** The end a write asks Session to judge: a finish attempt, or the append that ends a loop. */
export function askedEnd<P>(
  method: string,
  input: ExecutionMutation<P>,
  executions: Iterable<MemoryExecution>,
): AskedEnd | null {
  if (method === 'tryFinish') {
    const { intent, authorization } = input as Parameters<AgentJournal<P>['tryFinish']>[0]
    const conclusion = intent.conclusion.kind
    return {
      conclusion: conclusion === 'fail' ? 'failed' : conclusion,
      control: authorization.kind === 'cancel' ? String(authorization.control) : null,
    }
  }
  if (method !== 'appendLoop') return null
  const { append } = input as LoopJournalCommit<P>
  const ends = append.find(entry => entry.kind === 'finished')
  if (ends?.kind !== 'finished') return null
  const { outcome } = ends
  const loop = [...executions].find(item => item.id === input.execution)?.loop
  const cancelled = [...(loop?.entries ?? []), ...append].find(entry => entry.kind === 'cancelled')
  return {
    conclusion: outcome.kind === 'fail' ? 'failed' : outcome.kind,
    control: cancelled?.kind === 'cancelled' ? String(cancelled.control) : null,
  }
}

/** Session lets an asked end stand while the Run is still this one's to end; otherwise it changed. */
export function endRefusal(
  snapshot: WorkSnapshot,
  execution: string,
  ended: AskedEnd,
): Failure | undefined {
  const checked = judgeCompletion(snapshot, execution, ended.conclusion)
  const stands =
    ended.control !== null && checked.kind === 'cancelled'
      ? ended.conclusion === 'cancelled' &&
        cancellationDriveOf(checked.terminal, execution) === ended.control
      : checked.kind === 'allowed'
  return stands ? undefined : { kind: 'changed' }
}

/** A loop execution as its persisted view holds it; null when the view is of a checkpoint. */
export function loopProgressOf(view: ExecutionView, blobs: BlobStore): LoopProgress | null {
  if (view.opened === null || !isLoopRecord(view.opened.schema)) return null
  const entries = [...view.loop]
    .sort((a, b) => a.index - b.index)
    .map(item => loadedLoopEntry(item.entry, item.values, blobs))
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded))
    throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
  const last = view.steps.at(-1)
  return {
    entries,
    view: folded.ok,
    definition: view.opened.definition,
    step: last?.step ?? loopStep(0),
    inputBatch: last?.batch ?? null,
  }
}
