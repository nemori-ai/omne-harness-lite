import type {
  DurableEvidence,
  Effect,
  QueuePosition,
  ToolState,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import type { ProgramPosition, ToolTask } from '@omne-harness/tool-contract/provider'
import type { Snapshot } from './ledger-decider.ts'
import type { ReleaseBasis, ResultRecord } from './ledger-store.ts'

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

type Left = 'note' | 'duty'
const SOURCE_ENDED = 'settled-facts-source-ended'
/** What a blocked task leaves once its call is settled: a note nobody takes up again, or a duty. No kind but these five is ever blocked. */
const LEFT_BLOCKED: Readonly<Record<ToolTask['kind'], (diagnostic: string | null) => Left>> = {
  clock: () => 'note',
  'wait-registration': () => 'note',
  facts: diagnostic => (diagnostic === SOURCE_ENDED ? 'note' : 'duty'),
  settle: () => 'duty',
  release: () => 'duty',
  prepare: () => 'duty',
  start: () => 'duty',
  answer: () => 'duty',
  stop: () => 'duty',
  suspend: () => 'duty',
  deliver: () => 'duty',
  placeholder: () => 'duty',
  queue: () => 'duty',
  account: () => 'duty',
  'file-changes': () => 'duty',
  'resource-wait': () => 'duty',
  'fact-ack': () => 'duty',
}

/** What the effect of a call says that was ended for its caller while its execution went on. */
export const STILL_RUNNING = 'withdrawn-execution-still-running'
type Placed = 'goes on' | 'over' | 'ask the call'
const PLACED: Readonly<Record<ProgramPosition['state'], (effect: Effect | undefined) => Placed>> = {
  registered: () => 'goes on',
  handed: () => 'goes on',
  excluded: () => 'over',
  retained: effect =>
    effect?.kind === 'unknown' && effect.diagnostic === STILL_RUNNING ? 'ask the call' : 'over',
}

/** A call of a program works under the record of that program, and brings its end there: while it goes on, the record stays. */
export const placedOf = (position: ProgramPosition): Placed =>
  PLACED[position.state](position.state === 'retained' ? position.effect : undefined)

export const isOwed = ({ kind, state, diagnostic }: ToolTask): boolean =>
  state === 'pending' || LEFT_BLOCKED[kind](diagnostic) === 'duty'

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
