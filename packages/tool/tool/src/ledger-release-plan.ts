import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ContentBlock } from '@omne-harness/content-block'
import type {
  DurableEvidence,
  ToolOperationId,
  ToolFailure,
  ToolRenderedResult,
  ToolResult,
} from '@omne-harness/tool-contract'
import type {
  PreparationRecord,
  ReleaseRecord,
  ResultPolicy,
} from '@omne-harness/tool-contract/provider'
import { decodeToolOperationId } from '@omne-harness/tool-contract'
import { digestOf, sameFactValue } from './evidence.ts'
import { operationRecord, put, recall, type Mint, type Snapshot } from './ledger-decider.ts'
import { readResultValue } from './ledger-result-material.ts'
import type { CallRecord, ConfirmedEnvironment, LedgerWrite } from './ledger-store.ts'

export function settlementOperation(
  purpose: 'release-environment',
  place: unknown,
): ToolOperationId {
  const decoded = decodeToolOperationId(`${purpose}:${digestOf(place)}`)
  if ('failure' in decoded) throw new Error('invalid internal settlement operation')
  return decoded.ok
}

export function settledResultValue<B extends ContentBlock>(
  snapshot: Snapshot,
  policy: ResultPolicy<B>,
): Outcome<ToolResult<B> | null, ToolFailure> {
  const state = snapshot.call?.state
  const record = state?.phase === 'settled' ? snapshot.results.get(state.result) : undefined
  return record === undefined ? succeed(null) : readResultValue(record.value, policy)
}

export function processCustodyCovered<B extends ContentBlock>(
  snapshot: Snapshot,
  value: ToolRenderedResult<B> | null,
): boolean {
  const retained = value?.attachments ?? []
  return [...snapshot.facts.values()].every(
    saved =>
      saved.fact.kind !== 'process' ||
      saved.fact.blocks.every(({ content }) => {
        if ('ref' in content) return retained.some(ref => sameFactValue(ref, content.ref))
        return content.kind !== 'file'
      }),
  )
}

export function releaseIntent(preparation: PreparationRecord, custody: DurableEvidence) {
  return { preparation, custody }
}

type ReleasePlan = Readonly<{ release: ReleaseRecord; writes: readonly LedgerWrite[] }>

export function planEnvironmentRelease(
  snapshot: Snapshot,
  call: CallRecord,
  environment: ConfirmedEnvironment,
  final: DurableEvidence,
  custody: DurableEvidence,
  mint: Mint,
): Outcome<ReleasePlan | null, ToolFailure> {
  const preparation = call.preparations.find(item => item.operation === environment.preparation)
  if (preparation === undefined) return succeed(null)
  const known = snapshot.releases.get(preparation.operation)
  if (known !== undefined) return succeed({ release: known.release, writes: [] })
  const operation = settlementOperation('release-environment', {
    tenant: call.tenant,
    call: call.call,
    preparation: preparation.operation,
    final,
  })
  const inputDigest = digestOf(releaseIntent(preparation, custody))
  const operationReceipt = recall(snapshot, operation, inputDigest, 'plan-release')
  if ('failure' in operationReceipt) return operationReceipt
  const release: ReleaseRecord = {
    tenant: call.tenant,
    call: call.call,
    operation,
    adoption: preparation.adoption,
    inputDigest,
    preparation: preparation.operation,
    resource: environment.resources,
    custody,
  }
  return succeed({
    release,
    writes: [
      put({
        kind: 'environment-release',
        environmentRelease: {
          release,
          progress: { kind: 'pending', diagnostic: 'environment-release-pending' },
        },
      }),
      put({
        kind: 'task',
        task: {
          kind: 'release',
          operation,
          state: 'pending',
          diagnostic: null,
          release,
        },
      }),
      put(operationRecord({ ...release, inputDigest }, { kind: 'plan-release', release }, mint)),
    ],
  })
}

// The environment a call holds and every one it still owes, planned at once.
export function planOwedReleases(
  snapshot: Snapshot,
  call: CallRecord,
  final: DurableEvidence,
  custody: DurableEvidence,
  mint: Mint,
): Outcome<readonly ReleasePlan[], ToolFailure> {
  const plans: ReleasePlan[] = []
  const held = call.environment === null ? [] : [call.environment]
  for (const environment of [...held, ...(call.retired ?? [])]) {
    const planned = planEnvironmentRelease(snapshot, call, environment, final, custody, mint)
    if ('failure' in planned) return planned
    if (planned.ok !== null) plans.push(planned.ok)
  }
  return succeed(plans)
}

type Given = Readonly<{ writes: readonly LedgerWrite[]; retired: readonly ConfirmedEnvironment[] }>

// TL-80: given back once no process output lives only in it; a call leaving it keeps it owed until then.
export function giveBack(
  snapshot: Snapshot,
  call: CallRecord,
  use: 'holding' | 'leaving',
  mint: Mint,
): Outcome<Given, ToolFailure> {
  const retired = call.retired ?? []
  const done = call.environment
  if (done === null || snapshot.releases.has(done.preparation))
    return succeed({ writes: [], retired })
  if (!processCustodyCovered(snapshot, null))
    return succeed({ writes: [], retired: use === 'leaving' ? [...retired, done] : retired })
  const planned = planEnvironmentRelease(snapshot, call, done, done.resources, done.resources, mint)
  if ('failure' in planned) return planned
  return succeed({ writes: planned.ok?.writes ?? [], retired })
}
