import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ContentBlock } from '@omne-harness/content-block'
import type { DurableEvidence, ToolFailure, ToolRenderedResult } from '@omne-harness/tool-contract'
import type {
  ReleaseRecord,
  ReleaseProgress,
  ResultPolicy,
  ToolTask,
} from '@omne-harness/tool-contract/provider'
import { invalid, type MutationInput } from './boundary.ts'
import { mintEvidence, sameFactValue } from './evidence.ts'
import {
  operationRecord,
  put,
  recall,
  reply,
  type Decision,
  type Mint,
  type Snapshot,
} from './ledger-decider.ts'

import { taskKey, type CallRecord, type LedgerWrite } from './ledger-store.ts'
import { releaseBasisOf } from './ledger-start.ts'
import {
  planEnvironmentRelease,
  planOwedReleases,
  processCustodyCovered,
  settledResultValue,
} from './ledger-release-plan.ts'

type CleanupCommand = MutationInput<unknown> & Readonly<{ inputDigest: string }>
export type PlanReleaseCommand = CleanupCommand &
  Readonly<{ preparation: unknown; custody: DurableEvidence }>
export type RecordReleaseCommand = CleanupCommand &
  Readonly<{ release: unknown; outcome: ReleaseProgress }>
export type RecordTaskCommand = CleanupCommand & Readonly<{ task: unknown; resolution: unknown }>

function revisedCall(call: CallRecord, mint: Mint): LedgerWrite {
  const { source: _source, ...body } = call.state
  const state = { ...body, revision: mint.revision }
  return put({
    kind: 'call',
    call: {
      ...call,
      state: {
        ...state,
        source: mintEvidence(
          'state',
          { tenant: call.tenant, call: call.call },
          mint.revision,
          state,
        ),
      },
    },
  })
}

export function decidePlanRelease<B extends ContentBlock>(
  snapshot: Snapshot,
  command: PlanReleaseCommand,
  mint: Mint,
  unsupported: Outcome<never, ToolFailure>,
  value: ToolRenderedResult<B> | null,
): Decision<ReleaseRecord> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'plan-release')
  if ('failure' in known) return reply(known)
  if (known.ok?.receipt.kind === 'plan-release') return reply(succeed(known.ok.receipt.release))
  const call = snapshot.call
  if (call === null) return reply(invalid('call', 'unknown-call'))
  const preparation = call.preparations.find(item => sameFactValue(item, command.preparation))
  if (preparation === undefined || call.environment?.preparation !== preparation.operation)
    return reply(invalid('preparation', 'not-original-preparation'))
  const basis = releaseBasisOf(snapshot)
  if (basis?.kind !== 'physical-end' || call.state.phase !== 'settled')
    return reply(invalid('execution', 'original-ended-execution-required'))
  const result = snapshot.results.get(call.state.result)
  if (
    result?.custody.kind !== 'execution' ||
    !sameFactValue(result.custody.materialized, command.custody)
  )
    return reply(invalid('custody', 'not-original-result-custody'))
  if (
    result.terminal.kind !== 'completed' ||
    value === null ||
    !processCustodyCovered(snapshot, value)
  )
    return reply(unsupported)
  if (call.environment === null) return reply(invalid('preparation', 'not-original-preparation'))
  const planned = planEnvironmentRelease(
    snapshot,
    call,
    call.environment,
    basis.proof,
    command.custody,
    mint,
  )
  if ('failure' in planned) return reply(planned)
  if (planned.ok === null) return reply(invalid('preparation', 'not-original-preparation'))
  const { release, writes } = planned.ok
  if (
    !sameFactValue(release.resource, call.environment.resources) ||
    !sameFactValue(release.custody, command.custody)
  )
    return reply(invalid('release', 'not-original-release'))
  return {
    kind: 'commit',
    value: release,
    writes: [
      ...writes,
      ...(release.operation === command.operation
        ? []
        : [put(operationRecord(command, { kind: 'plan-release', release }, mint))]),
      revisedCall(call, mint),
    ],
  }
}

export function checkRelease(
  snapshot: Snapshot,
  command: RecordReleaseCommand,
): Outcome<
  | Readonly<{ kind: 'recalled'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'fresh'; release: ReleaseRecord; progress: ReleaseProgress }>,
  ToolFailure
> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'record-release')
  if ('failure' in known) return known
  if (known.ok?.receipt.kind === 'record-release')
    return succeed({ kind: 'recalled', evidence: known.ok.receipt.evidence })
  if (snapshot.call === null) return invalid('call', 'unknown-call')
  const original = [...snapshot.releases.values()].find(item =>
    sameFactValue(item.release, command.release),
  )
  if (original === undefined) return invalid('release', 'not-original-release')
  if (
    original.progress.kind === 'released' &&
    command.outcome.kind === 'released' &&
    !sameFactValue(original.progress.evidence, command.outcome.evidence)
  )
    return fail({ kind: 'conflict', operation: original.release.operation })
  return succeed({ kind: 'fresh', ...original })
}

export function decideRecordRelease(
  snapshot: Snapshot,
  command: RecordReleaseCommand,
  mint: Mint,
): Decision<DurableEvidence> {
  const checked = checkRelease(snapshot, command)
  if ('failure' in checked) return reply(checked)
  if (checked.ok.kind === 'recalled') return reply(succeed(checked.ok.evidence))
  const call = snapshot.call
  if (call === null) return reply(invalid('call', 'unknown-call'))
  const { release } = checked.ok
  const progress = checked.ok.progress.kind === 'released' ? checked.ok.progress : command.outcome
  const evidence = mintEvidence(
    'operation',
    { tenant: call.tenant, call: call.call, operation: command.operation },
    mint.revision,
    { release, progress },
  )
  const task: ToolTask = {
    kind: 'release',
    operation: release.operation,
    release,
    state: progress.kind === 'rejected' ? 'blocked' : 'pending',
    diagnostic: progress.kind === 'released' ? null : progress.diagnostic,
  }
  return {
    kind: 'commit',
    value: evidence,
    writes: [
      put({ kind: 'environment-release', environmentRelease: { release, progress } }),
      progress.kind === 'released'
        ? { kind: 'delete', key: taskKey(task) }
        : put({ kind: 'task', task }),
      put(operationRecord(command, { kind: 'record-release', evidence }, mint)),
      revisedCall(call, mint),
    ],
  }
}

export function decideRecordFactsTask<B extends ContentBlock>(
  snapshot: Snapshot,
  command: RecordTaskCommand,
  mint: Mint,
  unsupported: Outcome<never, ToolFailure>,
  policy: ResultPolicy<B>,
): Decision<DurableEvidence> {
  const known = recall(snapshot, command.operation, command.inputDigest, 'record-task')
  if ('failure' in known) return reply(known)
  if (known.ok?.receipt.kind === 'record-task') return reply(succeed(known.ok.receipt.evidence))
  const call = snapshot.call
  if (call === null) return reply(invalid('call', 'unknown-call'))
  const task = snapshot.tasks.find(item => sameFactValue(item, command.task))
  const resolution = command.resolution
  if (
    task?.kind !== 'facts' ||
    typeof resolution !== 'object' ||
    resolution === null ||
    !('kind' in resolution) ||
    resolution.kind !== 'blocked'
  )
    return reply(unsupported)
  if (
    !('reason' in resolution) ||
    (resolution.reason !== 'settled-facts-source-ended' &&
      resolution.reason !== 'settled-facts-source-unavailable') ||
    Object.keys(resolution).length !== 2
  )
    return reply(invalid('resolution', 'settled-facts-diagnostic-required'))
  if (
    call.state.phase !== 'settled' ||
    call.state.terminal.kind === 'completed' ||
    releaseBasisOf(snapshot)?.kind !== 'physical-end'
  )
    return reply(invalid('task', 'non-completed-settled-facts-required'))
  const evidence = mintEvidence(
    'operation',
    { tenant: call.tenant, call: call.call, operation: command.operation },
    mint.revision,
    { task, resolution },
  )
  const given = givenBackAtBarrier(snapshot, call, resolution.reason, policy, evidence, mint)
  if ('failure' in given) return reply(given)
  return {
    kind: 'commit',
    value: evidence,
    writes: [
      put({ kind: 'task', task: { ...task, state: 'blocked', diagnostic: resolution.reason } }),
      put(operationRecord(command, { kind: 'record-task', evidence }, mint)),
      revisedCall(call, mint),
      ...given.ok,
    ],
  }
}

// The source of an ended call said it has nothing more: what the result keeps of its output is all there is, so its environments go back.
function givenBackAtBarrier<B extends ContentBlock>(
  snapshot: Snapshot,
  call: CallRecord,
  reason: string,
  policy: ResultPolicy<B>,
  basis: DurableEvidence,
  mint: Mint,
): Outcome<readonly LedgerWrite[], ToolFailure> {
  if (reason !== 'settled-facts-source-ended') return succeed([])
  const value = settledResultValue(snapshot, policy)
  if ('failure' in value) return value
  if (value.ok === null || !processCustodyCovered(snapshot, value.ok)) return succeed([])
  const plans = planOwedReleases(snapshot, call, basis, basis, mint)
  if ('failure' in plans) return plans
  const writes = plans.ok.flatMap(each => each.writes)
  const settle = snapshot.tasks.find(task => task.kind === 'settle' && task.state === 'blocked')
  return succeed(
    writes.length === 0 || settle === undefined
      ? writes
      : [...writes, { kind: 'delete', key: taskKey(settle) }],
  )
}
