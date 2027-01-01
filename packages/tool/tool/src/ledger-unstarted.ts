import type {
  ControlRecord,
  Effect,
  ToolControl,
  ToolOperationId,
  ToolState,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import type { ToolTask } from '@omne-harness/tool-contract/provider'
import type { SyntheticNeed } from './ledger-result-preparation.ts'
import type { CallRecord, StartRejection } from './ledger-store.ts'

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

/** How a call that never started ends: its start did not go through, or a control ended it first. */
export type Unstarted =
  | Readonly<{ terminal: Extract<ToolTerminal, { kind: 'unavailable' | 'failed' }> }>
  | Readonly<{
      terminal: Extract<ToolTerminal, { kind: 'interrupted' }>
      closedResult: string
      by: ToolOperationId
    }>

export function unstartedOf(
  state: ToolState,
  tasks: readonly ToolTask[],
  { reason }: StartRejection,
): Unstarted {
  const control = endOfStarting(state, tasks)
  if (control === undefined) return { terminal: { kind: 'unavailable', reason } }
  const { operation, intent } = control
  const cause = { kind: 'control', operation, withdrawn: withdrawnBy(intent) } as const
  return {
    terminal: { kind: 'interrupted', cause },
    closedResult: ENDED_BEFORE_START,
    by: operation,
  }
}

export function needOf(end: Unstarted, { request: { consumer } }: CallRecord): SyntheticNeed {
  return 'by' in end
    ? { terminal: end.terminal, consumer, closedResult: end.closedResult }
    : { terminal: end.terminal, consumer }
}

export const effectOf = (end: Unstarted, rejection: StartRejection | null): Effect =>
  'by' in end && rejection !== null
    ? { kind: 'not-occurred', evidence: rejection.exclusion }
    : { kind: 'not-started' }

export const stoppedBy = (
  end: Unstarted,
  controls: readonly ControlRecord[],
  evidence: ControlRecord['source'],
): readonly ControlRecord[] =>
  controls.map(each =>
    'by' in end && each.operation === end.by
      ? { ...each, progress: { kind: 'stopped', evidence } }
      : each,
  )
