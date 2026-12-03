import type { BlockId } from '@omne-harness/content-block'
import {
  decodeActionId,
  type ActionId,
  type ActionToolCall,
  type AgentExecutionId,
  type ConsumerRef,
  type LoopData,
  type LoopEffectTarget,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { AGENT_OWNER } from '../identities.ts'
import { isRecord, requestOf } from './loop-request.ts'

// A program's call to the outside as Agent asks it, read from the recorded request: the engine asks admission with it, the qualification checks it.

export type LoopToolCall = Readonly<{ original: ActionToolCall; effectiveArguments: string }>

type JsonTree = ActionToolCall['arguments']

export function minted<T>(outcome: Outcome<T, unknown>, text: string): T {
  if ('failure' in outcome) throw new TypeError(`the loop engine minted ${text}, which was refused`)
  return outcome.ok
}

/** The action of a loop call; each attempt after the first, sent again once the Model took no call, has its own. */
export function loopAction(call: number, attempt = 0): ActionId {
  const text = attempt === 0 ? `loop-call-${call}` : `loop-call-${call}-a${attempt}`
  const action = decodeActionId(text)
  if (!('ok' in action)) throw new TypeError(`${text} is not an action id`)
  return action.ok
}

export const loopConsumer = (execution: AgentExecutionId, action: ActionId): ConsumerRef => ({
  owner: AGENT_OWNER,
  work: execution,
  position: action,
  purpose: 'action',
})

function treeOf(value: LoopData): JsonTree {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: JSON.stringify(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(treeOf) }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, item]) => ({ key, value: treeOf(item) })),
  }
}

/** The tool call a recorded request amounts to, or null when the record does not hold one for this target. */
export function loopToolCall(
  call: number,
  target: LoopEffectTarget,
  request: LoopData,
): LoopToolCall | null {
  const asked = isRecord(request) ? requestOf('tool', request) : null
  if (asked === null || typeof asked === 'string' || asked.kind !== 'tool') return null
  if (target.kind !== 'tool' || target.tool !== asked.tool || target.action !== loopAction(call))
    return null
  return {
    original: {
      kind: 'tool_call',
      id: `loop-call-${call}` as BlockId,
      visibility: { toHuman: false, toModel: false },
      callId: `loop-call-${call}`,
      name: asked.tool,
      arguments: treeOf(asked.arguments),
    },
    effectiveArguments: JSON.stringify(asked.arguments),
  }
}
