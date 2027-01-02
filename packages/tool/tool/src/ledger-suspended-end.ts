import { succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  type ControlRecord,
  type DurableEvidence,
  type ResponseRecord,
  type ToolFailure,
  type ToolOperationId,
  type ToolState,
  type ToolTerminal,
  type WaitRecord,
} from '@omne-harness/tool-contract'
import { invalid, type MutationInput } from './boundary.ts'
import { sameFactValue } from './evidence.ts'
import { currentWait } from './ledger-background.ts'
import {
  put,
  queueTask,
  reply,
  settlementWrites,
  syntheticChannels,
  type Decision,
  type Mint,
  type Snapshot,
} from './ledger-decider.ts'
import { releasedQueue } from './ledger-ending.ts'
import { giveBack } from './ledger-release-plan.ts'
import type { PreparedSynthetic, SyntheticDecision } from './ledger-result-preparation.ts'
import { deleteTasks, dropSuspensionContent, nextState } from './ledger-start.ts'
import { commonOf, type StateBody } from './ledger-state.ts'
import {
  taskKey,
  type CallRecord,
  type LedgerWrite,
  type SuspensionLedgerRecord,
} from './ledger-store.ts'

export type Interrupted = Extract<ToolTerminal, { kind: 'interrupted' }>
type Committed = NonNullable<SuspensionLedgerRecord['checkpoint']>

/** How a call ends at its wait: by what, in which words, and what is left on its controls and its clock. */
export type SuspendedEnd = Readonly<{
  terminal: Interrupted
  closedResult: string
  controls: readonly ControlRecord[]
  timing: ToolState['timing']
  /** What closed the wait; the end of the call itself when nothing else did. */
  closedBy: DurableEvidence | null
}>

export function invalidationOperation(wait: string): ToolOperationId | null {
  const decoded = decodeToolOperationId(`${wait}/invalidate`)
  return 'ok' in decoded ? decoded.ok : null
}

export function closedTiming(timing: ToolState['timing']): ToolState['timing'] {
  return timing.kind === 'paused' || timing.kind === 'closed'
    ? { kind: 'closed', accumulatedMs: timing.accumulatedMs }
    : timing
}

const NOT_COMMITTED = invalid('checkpoint', 'not-committed-by-suspend')

export function committedAt(
  { call, suspensions }: Snapshot,
  checkpoint: DurableEvidence,
): Outcome<Committed, ToolFailure> {
  if (call?.start == null) return NOT_COMMITTED
  for (const { checkpoint: committed } of suspensions.values())
    if (committed !== null && sameFactValue(committed.payload, checkpoint))
      return succeed(committed)
  return NOT_COMMITTED
}

/** Segments of this call ran before it waited, so its effect is unknown and never said to be none. */
const EFFECT = { kind: 'unknown', diagnostic: 'suspended-segments-effect-unreported' } as const

export const UNUSED_ANSWER = 'The answer it waited for had arrived, but it was not used. '
export const hasAnswer = ({ response }: ResponseRecord): boolean =>
  response.kind !== 'decision' || response.value.kind !== 'no-answer'

/** What a stop says of the wait: the words kept for a wait nobody answered do not fit one that was. */
function wordsOfStop(closedResult: string, wait: WaitRecord): string {
  return wait.phase === 'responding' && hasAnswer(wait.response)
    ? `This call was stopped while it waited. ${UNUSED_ANSWER}What ran before the wait may have had effects; nothing ran after it.`
    : closedResult
}

/** Settles a call at the checkpoint it waits at, or was about to resume from: its wait is closed and no segment follows. */
export function endAtCheckpoint(
  snapshot: Snapshot,
  call: CallRecord,
  command: Omit<MutationInput<unknown>, 'principal'> & Readonly<{ inputDigest: string }>,
  { payload: checkpoint, exclusion }: Committed,
  { terminal, closedResult, controls, timing, closedBy }: SuspendedEnd,
  prepared: PreparedSynthetic | null,
  mint: Mint,
): Extract<Decision<ToolState>, { kind: 'commit' }> | SyntheticDecision<never> {
  const wait = currentWait(snapshot)
  if (wait === undefined) return reply<never>(invalid('wait', 'no-current-wait'))
  const invalidation = invalidationOperation(wait.record.intent.wait)
  if (invalidation === null) return reply<never>(invalid('wait', 'no-invalidation-operation'))
  const { consumer } = call.request
  const words =
    terminal.cause.kind === 'resume-rejected'
      ? closedResult
      : wordsOfStop(closedResult, wait.record)
  const made = syntheticChannels(command, { terminal, consumer, closedResult: words }, prepared)
  if ('kind' in made) return made
  if ('failure' in made) return reply<never>(made)
  const settled = settlementWrites(snapshot, command, consumer, terminal, made.ok, mint, EFFECT)
  if ('failure' in settled) return reply<never>(settled)
  const { version, delivery } = settled.ok.version
  const current = commonOf(call.state)
  const relation =
    call.state.relation === 'background'
      ? ({ relation: 'background' } as const)
      : ({ relation: 'foreground', foreground: { kind: 'final', result: version } } as const)
  const body: StateBody = {
    ...current,
    phase: 'settled',
    wait: { kind: 'none' },
    result: version,
    ...relation,
    terminal,
    effect: EFFECT,
    execution: { kind: 'suspended', checkpoint },
    timing: closedTiming(timing),
    queue: releasedQueue(current.queue, exclusion),
    controls,
    delivery,
  }
  const state = nextState(call, body, mint.revision)
  const given = giveBack(snapshot, call, mint)
  if ('failure' in given) return reply<never>(given)
  const writes: LedgerWrite[] = [
    put({ kind: 'call', call: { ...call, state } }),
    ...settled.ok.writes,
    ...dropSuspensionContent(snapshot),
    put({
      kind: 'wait',
      wait: {
        ...wait,
        record: {
          intent: wait.record.intent,
          phase: 'closed',
          cause: closedBy === null ? 'terminal' : 'cancelled',
          evidence: closedBy ?? state.source,
        },
      },
    }),
    ...deleteTasks(snapshot, ['queue', 'stop', 'suspend', 'prepare', 'start']),
    ...snapshot.tasks.flatMap(task =>
      task.kind === 'wait-registration' && task.action === 'ensure'
        ? [{ kind: 'delete', key: taskKey(task) } as const]
        : [],
    ),
    put({
      kind: 'task',
      task: {
        kind: 'wait-registration',
        operation: invalidation,
        state: 'pending',
        diagnostic: null,
        wait: wait.record.intent.wait,
        action: 'invalidate',
        evidence: state.source,
      },
    }),
    put({ kind: 'task', task: queueTask(command.operation, state.source) }),
    ...given.ok,
  ]
  return { kind: 'commit', value: state, writes }
}
