import type {
  AgentCheckpoint,
  AgentExecutionId,
  DurableEvidence,
  FailureCandidate,
  PendingCall,
  StepId,
  VoidedIntent,
} from '@omne-harness/agent-contract'
import type * as M from '@omne-harness/model-contract'
import { agentEvidence } from '../identities.ts'
import { noReplyReason, type ModelResult } from '../model-result.ts'

export const LOST_CONTACT = 'lost-contact'

export function lostModelResult(call: M.ModelCallId, evidence: DurableEvidence): ModelResult {
  const fault: M.ModelFault = {
    cause: 'runtime-lost',
    diagnostic: LOST_CONTACT,
    upstreamStatus: null,
  }
  return {
    kind: 'unusable',
    produced: {
      producer: { kind: 'model', call },
      version: LOST_CONTACT,
      delivery: null,
      source: evidence,
    },
    settlement: { termination: { kind: 'failed', fault }, source: evidence },
    parts: [],
  }
}

export function lostIntent(
  at: Pick<AgentCheckpoint, 'voided'>,
  call: Readonly<{
    step: StepId
    pending: Extract<PendingCall, { kind: 'model' }> | null
    lost: DurableEvidence | null
  }>,
): Partial<Pick<AgentCheckpoint, 'voided'>> {
  const { step, pending, lost } = call
  if (pending === null || lost === null) return {}
  const { action, reference } = pending
  const record = { kind: 'model' as const, step, action, reference, cause: 'lost' as const }
  return { voided: [...at.voided, { ...record, basis: lost }] }
}

export function unacceptedIntent(
  step: StepId,
  pending: Extract<PendingCall, { kind: 'model' }>,
  basis: DurableEvidence,
): VoidedIntent {
  const { action, reference } = pending
  return { kind: 'model', step, action, reference, cause: 'not-accepted', basis }
}

export function voidedModelIntents(voided: readonly VoidedIntent[], step: StepId): number {
  return voided.filter(item => item.kind === 'model' && item.step === step).length
}

export type UnusableResult = Extract<ModelResult, { kind: 'unusable' }>

/** The Run ends without a reply: the candidate names the call, its result and the fault of the supplier. */
export function noReplyEnd(
  execution: AgentExecutionId,
  step: StepId,
  call: M.ModelCallId,
  result: UnusableResult,
  at: FailureCandidate['at'],
) {
  const { termination } = result.settlement
  const failure: FailureCandidate = {
    kind: 'no-reply',
    step,
    at,
    source: result.settlement.source,
    call,
    result: result.produced,
    ...(termination.kind === 'failed' ? { fault: termination.fault } : {}),
  }
  const cause = agentEvidence(`${execution}/${step}/${noReplyReason(result)}`, failure)
  return { kind: 'try-finish' as const, conclusion: { kind: 'fail' as const, cause }, failure }
}
