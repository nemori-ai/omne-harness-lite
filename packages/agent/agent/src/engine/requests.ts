import { createHash } from 'node:crypto'
import type { BlockId } from '@omne-harness/content-block'
import {
  loopCallAction,
  loopDetachAction,
  loopLiveAction,
  loopReadAction,
  loopNamedCallOf,
  type ActionId,
  type ActionToolCall,
  type AgentExecutionId,
  type ConsumerRef,
  type ExecutionRevision,
  type LoopData,
  type LoopEffectTarget,
  type LoopNamedCall,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { canonical } from '../canonical.ts'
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
export const loopAction = (call: number, attempt = 0): ActionId =>
  minted(loopCallAction(call, attempt), `the action of call ${call}`)

export const loopRead = (call: number): ActionId =>
  minted(loopReadAction(call), `the action of read ${call}`)

export const loopLive = (call: number): ActionId =>
  minted(loopLiveAction(call), `the action of live call control ${call}`)

export const loopDetached = (call: number): ActionId =>
  minted(loopDetachAction(call), `the action of call ${call}, not waited for`)

export function keptRequestIdentity(
  execution: AgentExecutionId,
  action: ActionId,
  at: ExecutionRevision,
  kept: unknown,
  kind: 'request' | 'allowed',
): string {
  const held = createHash('sha256').update(canonical(kept)).digest('hex').slice(0, 32)
  return `${execution}/${action}/${at}/${held}/${kind}`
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

/** The call of a model by its name that this call of the record is, or null when it is none. */
export function namedCallAt(
  view: Pick<LoopRecordView, 'calls'>,
  call: number,
): LoopNamedCall | null {
  const recorded = view.calls[call - 1]
  return recorded !== undefined && 'target' in recorded
    ? loopNamedCallOf(recorded.target, recorded.request)
    : null
}

/** What call `call` asked with, as the record has it. */
export function requestAt(view: Pick<LoopRecordView, 'calls'>, call: number): LoopData {
  const recorded = view.calls[call - 1]
  return (recorded !== undefined && 'request' in recorded ? recorded.request : null) ?? null
}

/** The tool action a call of a model by its name is judged as: the one its gate names, under the action of the call. */
export function gatedToolCall(
  call: number,
  gate: Readonly<{ name: string; arguments: LoopData }>,
): LoopToolCall | null {
  return loopToolCall(call, { kind: 'tool', tool: gate.name, action: loopAction(call) }, gate)
}

/** The tool and arguments a recorded request asks, or null when the record does not hold one for this target. */
export function askedTool(
  call: number,
  target: LoopEffectTarget,
  request: LoopData,
): Readonly<{ tool: string; arguments: LoopData }> | null {
  const asked = isRecord(request) ? requestOf('tool', request) : null
  if (asked === null || typeof asked === 'string' || asked.kind !== 'tool') return null
  if (target.kind !== 'tool' || target.tool !== asked.tool) return null
  if (target.action !== loopAction(call) && target.action !== loopDetached(call)) return null
  return { tool: asked.tool, arguments: asked.arguments }
}

/** The tool call a recorded request amounts to, or null when the record does not hold one for this target. */
export function loopToolCall(
  call: number,
  target: LoopEffectTarget,
  request: LoopData,
): LoopToolCall | null {
  const asked = askedTool(call, target, request)
  return asked === null ? null : ownToolCall(`loop-call-${call}`, asked.tool, asked.arguments)
}

export const ownToolCall = (id: string, tool: string, given: LoopData): LoopToolCall => ({
  original: {
    kind: 'tool_call',
    id: id as BlockId,
    visibility: { toHuman: false, toModel: false },
    callId: id,
    name: tool,
    arguments: treeOf(given),
  },
  effectiveArguments: JSON.stringify(given),
})
