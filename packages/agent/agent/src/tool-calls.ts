import {
  admissionPassageOf,
  toolActionOf,
  type Access,
  type Action,
  type ActionBatch,
  type ActionId,
  type ActionSlot,
  type ActionToolCall,
  type AgentExecutionId,
  type CardAnswer,
  type CardRemark,
  type ConsumerRef,
  type DurableEvidence,
  type Material,
  type PendingCall,
  type ProducedResult,
  type StepId,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  resolveToolInvocationRef,
  type ToolCallId,
  type ToolInvokeRequest,
  type ToolDelivery,
} from '@omne-harness/tool-contract'
import { judgeToolInvokeRequest } from '@omne-harness/tool-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { canonical } from './canonical.ts'
import { json, plain } from './receiving-values.ts'

export const fixedToolRequestSchema = {
  owner: 'agent',
  name: 'fixed-tool-request',
  revision: '1',
  digest: 'agent:fixed-tool-request/1',
} as const

export function toolRequestMaterial(
  request: ToolInvokeRequest,
): Extract<Material<ContentBlock>, { kind: 'facts' }> {
  return { kind: 'facts', schema: fixedToolRequestSchema, value: json(request) }
}

function minted<T>(result: Outcome<T, unknown>): T {
  if ('failure' in result) throw new Error('invalid derived Tool action identity')
  return result.ok
}

export function argumentsText(value: ActionToolCall['arguments']): string {
  switch (value.kind) {
    case 'null':
      return 'null'
    case 'string':
      return JSON.stringify(value.value)
    case 'boolean':
      return String(value.value)
    case 'number':
      return value.lexeme
    case 'array':
      return `[${value.items.map(argumentsText).join(',')}]`
    case 'object':
      return `{${value.entries.map(entry => `${JSON.stringify(entry.key)}:${argumentsText(entry.value)}`).join(',')}}`
  }
}

export function actionOf(step: StepId, original: ActionToolCall, ordinal: number): Action {
  const id = minted(toolActionOf(step, ordinal))
  return {
    id,
    original: { callId: original.callId },
    effectiveArguments: argumentsText(original.arguments),
    call: null,
    judgment: { kind: 'pending', passage: minted(admissionPassageOf(id)) },
  }
}

export function toolConsumer(execution: AgentExecutionId, action: Action): ConsumerRef {
  return { owner: '@omne-harness/agent', work: execution, position: action.id, purpose: 'action' }
}

export type HandBack = Readonly<{ card: DurableEvidence; answer: CardAnswer | CardRemark }>

export function fixedRequestOf(material: Material<ContentBlock>): ToolInvokeRequest | null {
  if (material.kind !== 'facts' || canonical(material.schema) !== canonical(fixedToolRequestSchema))
    return null
  let value: unknown
  try {
    value = plain(material.value)
  } catch {
    return null
  }
  const checked = judgeToolInvokeRequest(value)
  return 'failure' in checked ? null : checked.ok
}

export type AssociatedToolCall = Extract<PendingCall, { kind: 'tool'; association: 'associated' }>

export function slotOf(batch: ActionBatch, action: ActionId): ActionSlot | undefined {
  return batch.slots.find(slot => slot.action === action)
}

export function toolCallOf<P>(access: Access<P>, pending: AssociatedToolCall): ToolCallId {
  return minted(resolveToolInvocationRef(pending.reference, access.tenant)).call
}

export const PLACEHOLDER_VERSION = 'placeholder'

export function toolPlaceholderProduced(
  call: ToolCallId,
  delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'placeholder' }>,
): ProducedResult {
  return {
    producer: { kind: 'tool', call },
    version: PLACEHOLDER_VERSION,
    delivery: delivery.delivery,
    source: delivery.evidence,
  }
}
