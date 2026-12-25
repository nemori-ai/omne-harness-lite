import { closingWrites, programUnsettled } from './ledger-positions.ts'
import { settleResultBodies } from './ledger-result-uses.ts'
import { checkBodyReferences } from './ledger-body-entries.ts'
import type { ToolInstant } from '@omne-harness/tool-contract/provider'
import type { ResultValue } from './ledger-result-material.ts'
import { matchesFinalValue } from './fact-values.ts'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  DurableEvidence,
  ToolExecutionRef,
  ToolFailure,
  ToolResultVersion,
  ToolState,
} from '@omne-harness/tool-contract'
import type { ToolFinalEnvelope, ToolTask } from '@omne-harness/tool-contract/provider'
import { invalid } from './boundary.ts'
import { mintEvidence, resultVersion, sameFactValue } from './evidence.ts'
import { instantAfter } from './instant.ts'
import { measuredDuration, settlementAccount, usageEndingOf } from './ledger-account.ts'
import {
  firstResultWrites,
  operationRecord,
  put,
  recall,
  reply,
  stateRevision,
  type Decision,
  type Mint,
  type Snapshot,
  type LateVersion,
} from './ledger-decider.ts'
import { planOwedReleases, processCustodyCovered } from './ledger-release-plan.ts'

import { lateVersionOf, releasedQueue } from './ledger-ending.ts'
import { owedFileChanges } from './ledger-file-changes.ts'
import { dropSuspensionContent, nextState, type WriteCommand } from './ledger-start.ts'
import { type StateBody } from './ledger-state.ts'
import {
  taskKey,
  type CallRecord,
  type CleanupDuty,
  type LedgerWrite,
  type ResultRecord,
  type FactEventRecord,
} from './ledger-store.ts'

type Final<B extends ContentBlock> = ToolFinalEnvelope<B>
export type PreserveCommand = WriteCommand &
  Readonly<{
    execution: ToolExecutionRef
    basis: DurableEvidence
  }>
export type SettlementCheck =
  | Readonly<{ kind: 'recalled'; state: ToolState }>
  | Readonly<{
      kind: 'fresh'
      call: CallRecord
      saved: FactEventRecord
      task: Extract<ToolTask, { kind: 'queue' | 'settle' | 'account' | 'facts' | 'clock' }>
      late: LateVersion | null
    }>

export function checkSettlement(
  snapshot: Snapshot,
  command: PreserveCommand,
): Outcome<SettlementCheck, ToolFailure> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'preserve-result')
  if ('failure' in known) return known
  const call = snapshot.call
  if (call === null) return invalid('call', 'unknown-call')
  if (call.execution === null || !sameFactValue(call.execution, command.execution))
    return invalid('execution', 'not-original-execution')
  if (known.ok !== undefined && known.ok.receipt.kind === 'preserve-result')
    return succeed({ kind: 'recalled', state: known.ok.receipt.state })
  if (stateRevision(snapshot) !== command.expected)
    return fail({ kind: 'stale-revision', current: stateRevision(snapshot) })
  const late = lateVersionOf(call.state)
  if (call.state.phase === 'settled' && late === null) {
    const result = snapshot.results.get(call.state.result)
    return fail({ kind: 'conflict', operation: result?.settledBy ?? command.operation })
  }
  if (
    (call.state.phase !== 'running' && late === null) ||
    call.start === null ||
    call.state.execution.kind !== 'live' ||
    !sameFactValue(call.start.execution, command.execution)
  )
    return invalid('execution', 'original-live-start-required')
  const task = snapshot.tasks.find(task => task.kind === 'settle')
  if (task === undefined || task.kind !== 'settle') return invalid('final', 'saved-final-required')
  const saved = [...snapshot.facts.values()].find(saved =>
    sameFactValue(saved.evidence, command.basis),
  )
  if (
    saved === undefined ||
    saved.fact.kind !== 'final' ||
    saved.fact.payload.kind !== 'pending' ||
    !sameFactValue(saved.start, call.start) ||
    !sameFactValue(task.basis, command.basis)
  )
    return invalid('final', 'not-original-final')
  if (call.state.relation === 'background' && saved.fact.terminal.kind === 'no-response')
    return invalid('terminal', 'background-no-response')
  if (saved.fact.terminal.kind === 'completed' && programUnsettled(snapshot))
    return invalid('program', 'positions-unsettled')
  return succeed({
    kind: 'fresh',
    call,
    task,
    saved,
    late,
  })
}

function settledTiming(current: ToolState['timing']): ToolState['timing'] {
  if (current.kind === 'running')
    return {
      ...current,
      kind: 'unknown',
      diagnostic: 'execution-end-clock-marker-unavailable',
    }
  if (current.kind === 'unknown') return current
  return { kind: 'closed', accumulatedMs: current.accumulatedMs }
}

function settledState<B extends ContentBlock>(
  call: CallRecord,
  final: Final<B>,
  basis: DurableEvidence,
  delivery: ResultRecord['delivery'],
  mint: Mint,
): Outcome<ToolState, ToolFailure> {
  const current = call.state
  const common = {
    call: call.call,
    label: current.label,
    revision: mint.revision,
    phase: 'settled',
    result: resultVersion(1),
    foreground:
      current.relation === 'foreground'
        ? ({ kind: 'final', result: resultVersion(1) } as const)
        : current.foreground,
    effect: final.effect,
    execution: { kind: 'ended', evidence: basis },
    timing: settledTiming(current.timing),
    controls: current.controls,
    delivery,
    supplements: current.supplements,
    wait: { kind: 'none' },
    queue: releasedQueue(current.queue, basis),
  } as const
  const source = mintEvidence('state', { tenant: call.tenant, call: call.call }, mint.revision, {
    ...common,
    relation: current.relation,
    terminal: final.terminal,
  })
  if (current.relation === 'background') {
    if (final.terminal.kind === 'no-response') return invalid('terminal', 'background-no-response')
    return succeed({ ...common, relation: 'background', terminal: final.terminal, source })
  }
  return succeed({ ...common, relation: 'foreground', terminal: final.terminal, source })
}

// The logical terminal and the foreground final stay; the real end, effect and result come in as a
// late supplement, and only now does the running execution give back its queue position.
function lateState<B extends ContentBlock>(
  call: CallRecord,
  final: Final<B>,
  basis: DurableEvidence,
  record: ResultRecord,
  mint: Mint,
): Outcome<ToolState, ToolFailure> {
  const { source: _source, ...current } = call.state
  if (current.phase !== 'settled' || record.delivery.kind !== 'pending')
    return invalid('call', 'late-version-needs-a-logical-terminal')
  const body: StateBody = {
    ...current,
    revision: mint.revision,
    effect: final.effect,
    execution: { kind: 'ended', evidence: basis },
    queue: releasedQueue(current.queue, basis),
    supplements: [
      ...current.supplements,
      {
        result: record.result,
        actual: final.terminal,
        delivery: record.delivery,
        source: record.source,
      },
    ],
  }
  return succeed(nextState(call, body, mint.revision))
}

function settledFinals(
  snapshot: Snapshot,
  saved: FactEventRecord,
  result: ToolResultVersion,
  settlement: DurableEvidence,
): LedgerWrite[] {
  return [...snapshot.facts.values()].flatMap(alias => {
    const { fact } = alias
    if (fact.kind !== 'final' || !sameFactValue(alias.start, saved.start)) return []
    const settled = { ...fact, payload: { kind: 'settled', result, settlement } } as const
    return [put({ kind: 'fact-event', fact: { ...alias, fact: settled } })]
  })
}

export function decidePreserveResult<B extends ContentBlock>(
  snapshot: Snapshot,
  command: PreserveCommand,
  final: Final<B>,
  value: ResultValue,
  clocked: Readonly<{ settledAt: ToolInstant | null; graceMs: number }>,
  mint: Mint,
  /** The final the ledger holds, when the result kept is another: the store rejects the one held. */
  held: Final<B> = final,
): Decision<ToolState> {
  const { settledAt, graceMs } = clocked
  const orphanDue = settledAt === null ? null : instantAfter(settledAt, graceMs)
  const checked = checkSettlement(snapshot, command)
  if ('failure' in checked) return reply(checked)
  if (checked.ok.kind === 'recalled') return reply(succeed(checked.ok.state))
  const { call, saved, task, late } = checked.ok
  if (!matchesFinalValue(saved.kept ?? saved.value, held))
    return reply(invalid('final', 'not-original-final'))
  const materialized = mintEvidence(
    'result-custody',
    { tenant: call.tenant, call: call.call, operation: command.operation },
    mint.revision,
    { final: saved.evidence, value },
  )
  const completed = final.terminal.kind === 'completed'
  const covered = completed && processCustodyCovered(snapshot, final.result)
  const planned = covered
    ? planOwedReleases(snapshot, call, saved.evidence, materialized, mint)
    : succeed([])
  if ('failure' in planned) return reply(planned)
  const plan = planned.ok[0] ?? null
  if (planned.ok.some(each => each.release.operation === command.operation))
    return reply(fail({ kind: 'conflict', operation: command.operation }))
  if (call.environment === null)
    return reply(invalid('environment', 'original-preparation-required'))
  const diagnostic = completed
    ? 'process-output-independent-custody-required'
    : 'non-completed-output-barrier-unconfirmed'
  const cleanup: CleanupDuty =
    plan === null
      ? {
          kind: 'awaiting-independent-custody',
          preparation: call.environment.preparation,
          diagnostic,
        }
      : { kind: 'planned', operation: plan.release.operation }
  const first = firstResultWrites(
    command,
    call.request.consumer,
    final.terminal,
    final.effect,
    value,
    {
      kind: 'execution',
      final: saved.evidence,
      finalValue: saved.value,
      materialized,
      cleanup,
    },
    mint,
    late,
  )
  const references = checkBodyReferences([
    ...final.result.attachments,
    ...final.result.content.flatMap(block => ('ref' in block ? [block.ref] : [])),
    ...(final.result.original.kind === 'offloaded'
      ? final.result.original.summary.flatMap(block => ('ref' in block ? [block.ref] : []))
      : []),
  ])
  if ('failure' in references) return reply(references)
  const uses = settleResultBodies(snapshot, first.version.record, orphanDue)
  if ('failure' in uses) return reply(uses)
  if (saved.fact.kind !== 'final' || saved.fact.payload.kind !== 'pending')
    return reply(invalid('final', 'pending-final-required'))
  const state =
    late !== null
      ? lateState(call, final, saved.evidence, first.version.record, mint)
      : settledState(call, final, saved.evidence, first.version.delivery, mint)
  if ('failure' in state) return reply(state)
  const writes: LedgerWrite[] = [
    put({ kind: 'call', call: { ...call, state: state.ok } }),
    ...first.writes,
    ...settlementAccount(
      snapshot,
      call,
      usageEndingOf(state.ok, final.terminal),
      measuredDuration(call.startedAt, settledAt),
      mint,
    ),
    ...uses.ok,
    ...dropSuspensionContent(snapshot),
    ...owedFileChanges(call.request, command.operation, {
      kind: 'over',
      result: first.version.version,
      touches: value.fileTouches,
    }),
    put(operationRecord(command, { kind: 'preserve-result', state: state.ok }, mint)),
    put({
      kind: 'task',
      task: {
        kind: 'queue',
        operation: command.operation,
        state: 'pending',
        diagnostic: null,
        basis: saved.evidence,
      },
    }),
    ...planned.ok.flatMap(each => each.writes),
    // TL-69: a program that ends another way than by returning is closed for all of its calls.
    ...(completed || snapshot.program?.fence !== undefined
      ? []
      : closingWrites(snapshot, 'all', 'failed')),
  ]
  writes.push(...settledFinals(snapshot, saved, first.version.version, state.ok.source))
  if (plan === null)
    writes.push(put({ kind: 'task', task: { ...task, state: 'blocked', diagnostic } }))
  else writes.push({ kind: 'delete', key: taskKey(task) })
  if (completed)
    for (const current of snapshot.tasks)
      if (current.kind === 'facts') writes.push({ kind: 'delete', key: taskKey(current) })
  if (state.ok.timing.kind === 'unknown')
    writes.push(
      put({
        kind: 'task',
        task: {
          kind: 'clock',
          operation: task.operation,
          state: 'blocked',
          diagnostic: state.ok.timing.diagnostic,
          basis: saved.evidence,
        },
      }),
    )
  return { kind: 'commit', writes, value: state.ok }
}
