import type {
  ControlRecord,
  DurableEvidence,
  QueuePosition,
  ToolControl,
  ToolState,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import type { ToolTask } from '@omne-harness/tool-contract/provider'
import type { Snapshot } from './ledger-decider.ts'
import type { ReleaseBasis, ResultRecord } from './ledger-store.ts'

export const ENDED_BEFORE_START = 'The call was ended before it started. Nothing ran.'

export function withdrawnBy(intent: ToolControl): boolean {
  return (
    intent.kind === 'withdraw' || (intent.kind === 'background' && intent.otherwise === 'withdraw')
  )
}

/** The control that asked a call to end while its first start was not accepted yet: its stop is still owed. */
export function endOfStarting(
  state: ToolState,
  tasks: readonly ToolTask[],
): ControlRecord | undefined {
  if (state.phase !== 'starting') return undefined
  const owed = tasks.flatMap(task =>
    task.kind === 'stop' && task.control.start.kind === 'start' ? [task.operation] : [],
  )
  return state.controls.find(({ operation }) => owed.includes(operation))
}

export function releasedQueue(queue: QueuePosition, evidence: DurableEvidence): QueuePosition {
  return queue.kind === 'held' || queue.kind === 'waiting'
    ? { ...queue, kind: 'released', evidence }
    : queue
}

// A withdraw settled the call while its execution still runs: its real final comes as a late version.
export function lateVersionOf(state: ToolState): Readonly<{ logical: ToolTerminal }> | null {
  return state.phase === 'settled' && state.execution.kind === 'live'
    ? { logical: state.terminal }
    : null
}

export function awaitsFinal(state: ToolState): boolean {
  return state.phase !== 'settled' || lateVersionOf(state) !== null
}

const FROM_THE_LEDGER: ReadonlySet<ToolTask['kind']> = new Set([
  'deliver',
  'placeholder',
  'account',
  'clock',
])

/** Nothing of the call still runs, and what it owes is done from the ledger alone: no process needs to hold it. */
export function needsNoExecution(state: ToolState, tasks: readonly ToolTask[]): boolean {
  return (
    !awaitsFinal(state) &&
    tasks.every(
      task => FROM_THE_LEDGER.has(task.kind) || (task.kind === 'facts' && task.state === 'blocked'),
    )
  )
}

// The result that holds the execution's own final: its late version when a withdraw ended the
// foreground first, otherwise the result of the call.
export function executionResultOf(
  snapshot: Snapshot,
  state: Extract<ToolState, { phase: 'settled' }>,
): ResultRecord | undefined {
  return snapshot.results.get(state.supplements.at(-1)?.result ?? state.result)
}

// A call settled without a start: the ledger rejected the start, or a control ended the call first.
export function unstartedReleaseBasis(snapshot: Snapshot): ReleaseBasis | null {
  const record = snapshot.call
  if (record === null || record.start !== null || record.state.phase !== 'settled') return null
  const result = snapshot.results.get(record.state.result)
  if (result === undefined) return null
  const receipt = snapshot.operations.get(result.settledBy)?.receipt.kind
  if (receipt === 'ledger-rejected') return { kind: 'ledger-rejected', result: result.source }
  return receipt === 'control' ? { kind: 'ended-before-start', result: result.source } : null
}
