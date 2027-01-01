import { succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  ClockSegment,
  ToolExecutionRef,
  ToolFailure,
  ToolStartRecord,
  ToolState,
} from '@omne-harness/tool-contract'
import type { StartProgress, ToolInstant } from '@omne-harness/tool-contract/provider'
import { invalid } from './boundary.ts'
import { mintEvidence } from './evidence.ts'
import {
  operationRecord,
  put,
  recall,
  reply,
  type Decision,
  type Mint,
  type Snapshot,
} from './ledger-decider.ts'
import { refusedResumeWrites } from './ledger-refused-resume.ts'
import type { PreparedSynthetic, SyntheticDecision } from './ledger-result-preparation.ts'
import {
  deleteTasks,
  gate,
  nextState,
  pendingState,
  rejectionWrites,
  stateOf,
  withReceipt,
  wrongPhase,
  type WriteCommand,
} from './ledger-start.ts'
import { commonOf, type CommonState, type StateBody } from './ledger-state.ts'
import type { CallRecord } from './ledger-store.ts'
import { timerSchedules } from './ledger-timers.ts'

export type RecordStartCommand = WriteCommand &
  Readonly<{
    invocation: ToolStartRecord
    outcome: StartProgress
    segment: ClockSegment | null
    execution: ToolExecutionRef
    startedAt?: ToolInstant | null
  }>

function startingCall(
  snapshot: Snapshot,
  command: RecordStartCommand,
  recordDigest: (record: ToolStartRecord) => string,
): Outcome<CallRecord & Readonly<{ start: NonNullable<CallRecord['start']> }>, ToolFailure> {
  const gated = gate(snapshot, command)
  if ('failure' in gated) return gated
  const { start } = gated.ok
  if (start === null || recordDigest(start) !== recordDigest(command.invocation))
    return invalid('invocation', 'not-the-start-record')
  if (gated.ok.state.phase !== 'starting') return wrongPhase(gated.ok.state.phase)
  return succeed({ ...gated.ok, start })
}

export function decideRecordStart(
  snapshot: Snapshot,
  command: RecordStartCommand,
  prepared: PreparedSynthetic | null,
  recordDigest: (record: ToolStartRecord) => string,
  mint: Mint,
): SyntheticDecision<ToolState> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'record-start')
  if ('failure' in known) return reply(known)
  if (known.ok !== undefined) return reply(succeed(stateOf(known.ok.receipt)))
  const gated = startingCall(snapshot, command, recordDigest)
  if ('failure' in gated) return reply(gated)
  const record = gated.ok
  const { outcome } = command
  switch (outcome.kind) {
    case 'started':
      return started(snapshot, record, command, mint)
    case 'rejected': {
      const rejection = { reason: outcome.reason, exclusion: outcome.exclusion }
      const writes = record.start.kind === 'resume' ? refusedResumeWrites : rejectionWrites
      const decided = writes(snapshot, record, command, rejection, prepared, mint)
      return withReceipt(decided, command, 'record-start', mint)
    }
    case 'not-started':
      return kept(
        record,
        command,
        { execution: { kind: 'starting', start: record.start.operation } },
        mint,
      )
    case 'unknown':
      return kept(
        record,
        command,
        { execution: { kind: 'unknown', start: record.start.operation } },
        mint,
      )
    default: {
      const exhaustive: never = outcome
      return exhaustive
    }
  }
}

function started(
  snapshot: Snapshot,
  record: CallRecord,
  command: RecordStartCommand,
  mint: Mint,
): Decision<ToolState> {
  const current = commonOf(record.state)
  const { relation } = record.state
  if (relation === 'foreground' && command.segment === null)
    return reply(invalid('segment', 'missing-for-foreground'))
  const clockKept = relation === 'foreground' && current.timing.kind === 'running'
  const timing: ToolState['timing'] = clockKept
    ? current.timing
    : relation === 'foreground' && command.segment !== null
      ? { kind: 'running', accumulatedMs: current.timing.accumulatedMs, segment: command.segment }
      : { kind: 'paused', accumulatedMs: current.timing.accumulatedMs }
  const body: StateBody = {
    ...current,
    phase: 'running',
    instance: command.execution.instance,
    execution: { kind: 'live', start: command.invocation.operation },
    timing,
    relation,
    wait: { kind: 'none' },
  }
  const state = nextState(record, body, mint.revision)
  return {
    kind: 'commit',
    writes: [
      put({
        kind: 'call',
        call: {
          ...record,
          state,
          execution: command.execution,
          startedAt: command.startedAt ?? null,
        },
      }),
      put(operationRecord(command, { kind: 'record-start', state }, mint)),
      ...deleteTasks(snapshot, ['start']),
      ...(clockKept ? [] : timerSchedules(record.request, timing, command.startedAt ?? null)),
      put({
        kind: 'task',
        task: {
          kind: 'facts',
          operation: command.invocation.operation,
          state: 'pending',
          diagnostic: null,
          basis: mintEvidence(
            'fact-reader',
            { tenant: record.tenant, call: record.call, start: command.invocation.operation },
            mint.revision,
            command.invocation,
          ),
        },
      }),
    ],
    value: state,
  }
}

function kept(
  record: CallRecord,
  command: RecordStartCommand,
  changes: Partial<CommonState>,
  mint: Mint,
): Decision<ToolState> {
  const state = pendingState(record, 'starting', changes, mint.revision)
  return {
    kind: 'commit',
    writes: [
      put({ kind: 'call', call: { ...record, state } }),
      put(operationRecord(command, { kind: 'record-start', state }, mint)),
    ],
    value: state,
  }
}
