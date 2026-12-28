import {
  foldLoopRecord,
  type Adoption,
  type CompactionState,
  type ExecutionMutation,
  type Failure,
  type InputBatch,
  type StepId,
  type LoopJournalCommit,
  type LoopRecordEntry,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { grownBy, overGrowing } from '@omne-harness/canonical-json/record'
import {
  cancellationDriveOf,
  judgeCompletion,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { BlobStore } from '../journal/decide.ts'
import { loadedLoopEntry } from '../journal/loop-entries.ts'
import { isLoopRecord, orderedLoop, type ExecutionView } from '../journal/view.ts'
import type { ExecutionProgress, MemoryExecution } from './journal.ts'

/** The task a compaction result is received for: the one the loop record asked for and has not adopted. */
export function compactionTaskOf(
  execution: MemoryExecution,
): Pick<CompactionState, 'task' | 'consumption' | 'consumer'> | null {
  return execution.loop?.view.compactions.find(item => item.transition === null)?.task ?? null
}

export type LoopProgress = {
  entries: readonly LoopRecordEntry[]
  revisions: readonly number[]
  view: LoopRecordView
  definition: Adoption
  step: StepId
  inputBatch: InputBatch | null
}
type Progress = Readonly<{ loop: LoopProgress }>

export const stepOf = (execution: Progress): StepId => execution.loop.step

/** The batch the loop record holds; an execution without a loop record holds none anyone reads. */
export const heldBatch = (execution: ExecutionProgress): InputBatch | null =>
  execution.loop?.inputBatch ?? null

export const definitionOf = (execution: Progress): Adoption => execution.loop.definition

/** The step a loop execution stands at: the take that brought its latest batch. */
export const loopStep = (call: number): StepId => `loop-take-${call}` as StepId
export function loopCallOf(step: StepId): number | null {
  const call = /^loop-take-(\d+)$/u.exec(step)?.[1]
  return call === undefined ? null : Number(call)
}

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

type Loaded = {
  entries: readonly LoopRecordEntry[]
  revisions: readonly number[]
  readonly fresh: { entries: LoopRecordEntry[]; revisions: number[] }
}

const loadedIn = overGrowing<ExecutionView['loop'][number], Loaded, BlobStore>(
  () => ({ entries: [], revisions: [], fresh: { entries: [], revisions: [] } }),
  ({ fresh }, { entry, values, revision }, _at, blobs) => {
    fresh.entries.push(loadedLoopEntry(entry, values, blobs))
    fresh.revisions.push(revision)
  },
)

/** A loop execution as its persisted view holds it; null for an execution that keeps no loop record. */
export function loopProgressOf(view: ExecutionView, blobs: BlobStore): LoopProgress | null {
  if (view.opened === null || !isLoopRecord(view.opened.schema)) return null
  const loaded = loadedIn(orderedLoop(view), blobs)
  const { fresh } = loaded
  if (fresh.entries.length > 0) {
    loaded.entries = grownBy(loaded.entries, fresh.entries.splice(0))
    loaded.revisions = [...loaded.revisions, ...fresh.revisions.splice(0)]
  }
  const { entries, revisions } = loaded
  const folded = foldLoopRecord(entries)
  if (!('ok' in folded))
    throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
  const last = view.steps.at(-1)
  return {
    entries,
    revisions,
    view: folded.ok,
    definition: view.opened.definition,
    step: last?.step ?? loopStep(0),
    inputBatch: last?.batch ?? null,
  }
}
