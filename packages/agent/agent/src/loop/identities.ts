import {
  decodeActionId,
  decodeActionBatchId,
  decodeAgentOperationId,
  type ActionId,
  type ActionBatchId,
  type AgentOperationId,
  type ExecutionRevision,
  type StepId,
} from '@omne-harness/agent-contract'
import { attemptSuffix, minted } from '../identities.ts'

export function journalOperation(
  node: string,
  what: string,
  after: ExecutionRevision | null,
): AgentOperationId {
  const text = `${node}/${what}@${after ?? 'open'}`
  return minted(decodeAgentOperationId(text), text)
}

export function handoffOperation(
  kind: string,
  position: Readonly<{ step: StepId; node: string; slot: string | null }>,
  predecessor: ExecutionRevision,
): AgentOperationId {
  const slot = position.slot === null ? '' : `/${position.slot}`
  const text = `H/${kind}/${position.step}/${position.node}${slot}@${predecessor}`
  return minted(decodeAgentOperationId(text), text)
}

export function handoffStage(
  handoff: AgentOperationId,
  stage: 'prepare' | 'resolve',
): AgentOperationId {
  const text = `${handoff}/${stage}`
  return minted(decodeAgentOperationId(text), text)
}

export function mainAction(step: StepId, attempt = 0): ActionId {
  const text = `${step}/main${attemptSuffix(attempt, '-')}`
  return minted(decodeActionId(text), text)
}

export function mainBatch(step: StepId): ActionBatchId {
  const text = `${step}/actions`
  return minted(decodeActionBatchId(text), text)
}
