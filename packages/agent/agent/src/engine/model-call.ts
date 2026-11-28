import type {
  ActionId,
  ActionToolCall,
  AgentExecutionId,
  LoopData,
  PendingCall,
  Preparation,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelResult } from '../loop/model-result.ts'
import { mainConsumption, mainInvocation, stepOf } from '../loop/identities.ts'
import { mainPositionOf } from '../loop/snapshot-reads.ts'

// A model call of a loop execution, named by its call number: the number stands for the step of the current loop.

export type ModelPending = Extract<PendingCall, { kind: 'model' }>
export type ReadyRequest = Extract<Preparation, { kind: 'ready' }>

export const modelPosition = (execution: AgentExecutionId, call: number) =>
  mainPositionOf(execution, stepOf(call))

export function modelPending(
  tenant: TenantId,
  execution: AgentExecutionId,
  call: number,
  action: ActionId,
  ready: ReadyRequest,
): ModelPending {
  const step = stepOf(call)
  return {
    kind: 'model',
    purpose: 'main',
    action,
    consumption: mainConsumption(execution, step),
    position: modelPosition(execution, call),
    fixed: ready.source,
    reference: mainInvocation(tenant, execution, step),
  }
}

function dataOf(tree: ActionToolCall['arguments']): LoopData {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(dataOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(entry => [entry.key, dataOf(entry.value)]))
  }
}

/** What the decider hears of a model call: the reply's text and the actions it proposes, or why there is none. */
export function modelAnswer(result: ModelResult): LoopData {
  if (result.kind !== 'reply')
    return { ok: false, text: `the model gave no usable reply (${result.kind})`, actions: [] }
  const { blocks } = result.reply
  return {
    ok: true,
    text: blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n'),
    actions: blocks.flatMap(block =>
      block.kind === 'tool_call'
        ? [{ id: block.callId, name: block.name, arguments: dataOf(block.arguments) }]
        : [],
    ),
  }
}
