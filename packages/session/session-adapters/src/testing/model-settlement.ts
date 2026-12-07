import { completeEvidence } from './journal-values.ts'
import type {
  ActionId,
  ModelReplyAdmission,
  PendingCall,
  StepId,
} from '@omne-harness/agent-contract'
import type { CallBinding } from '@omne-harness/session-contract'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import type { CommonRoot } from './root.ts'
import type { LoopExecution } from './journal.ts'
import { loopStep, type LoopProgress } from './execution-progress.ts'
import { registration } from './call-registration.ts'
import { pendingCalls } from './pending.ts'
import { canonical } from './canonical.ts'

/** A model call the record settled for Session's control: its reply admitted or rejected. */
export type ModelSettlement = Readonly<{ revision: number; binding: CallBinding }>

type ModelPending = Extract<PendingCall, { kind: 'model' }>

// The step the loop stood in once the commit that issued this model action had landed.
function issuedStep({ entries, revisions }: LoopProgress, action: ActionId): StepId | null {
  const at = entries.findIndex(
    entry =>
      entry.kind === 'issued' && entry.target.kind === 'model' && entry.target.action === action,
  )
  if (at < 0) return null
  let step = loopStep(0)
  entries.forEach((entry, index) => {
    if (entry.kind === 'taken' && revisions[index]! <= revisions[at]!) step = loopStep(entry.call)
  })
  return step
}

function received(
  execution: LoopExecution,
  pending: ModelPending,
  admission: ModelReplyAdmission,
): boolean {
  return (
    execution.results.some(
      item =>
        item.consumption === pending.consumption &&
        item.result.producer.kind === 'model' &&
        item.result.producer.call === admission.call &&
        item.result.version === admission.resultVersion,
    ) ||
    execution.entries.some(
      item =>
        item.kind === 'received' &&
        item.consumption === pending.consumption &&
        canonical(item.consumer) === canonical(pending.position) &&
        item.delivery.producer === 'model' &&
        item.delivery.key.kind === 'result' &&
        item.delivery.key.reference === pending.reference &&
        item.delivery.key.result === admission.resultVersion,
    )
  )
}

// The one model call this admission judged, when the record holds its result and its registration is associated.
function bindingOf(
  root: CommonRoot,
  execution: LoopExecution,
  admission: ModelReplyAdmission,
): CallBinding | null {
  if (!admission.resultVersion || !completeEvidence(admission.source)) return null
  const candidates = pendingCalls(execution).filter((pending): pending is ModelPending => {
    if (pending.kind !== 'model' || pending.action !== admission.action) return false
    const value = resolveModelInvocationRef(pending.reference, execution.tenant)
    return 'ok' in value && value.ok.call === admission.call
  })
  const unique = new Map(candidates.map(pending => [canonical(pending), pending]))
  const pending = unique.size === 1 ? unique.values().next().value : undefined
  if (pending === undefined) return null
  if (issuedStep(execution.loop, pending.action) !== admission.step) return null
  if (!received(execution, pending, admission)) return null
  const value = registration(root, execution, pending)
  return value.kind === 'associated' ? value.binding : null
}

/** The settlements the reply admissions hold through a revision, each at the revision of the commit that admitted it. */
export function modelSettlements(
  root: CommonRoot,
  execution: LoopExecution,
  through: number,
): readonly ModelSettlement[] {
  return execution.admissions.flatMap(record => {
    if (record === undefined || !record.present) return []
    const revision = Number(record.publication.revision)
    const binding = revision > through ? null : bindingOf(root, execution, record.fact)
    return binding === null ? [] : [{ revision, binding }]
  })
}
