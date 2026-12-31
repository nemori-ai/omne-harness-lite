import {
  toolActionOf,
  type Access,
  type Action,
  type ActionId,
  type ActionToolCall,
  type AgentExecutionId,
  type DurableEvidence,
  type Failure,
  type LoopData,
  type LoopIssueTarget,
  type LoopRecordView,
  type PendingCall,
  type Preparation,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { outputValueOf, readOutputSchema } from '@omne-harness/model-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { AssistantMessage, UnparsedToolCallPart } from '@omne-harness/message'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { canonical } from '../canonical.ts'
import type { AgentDependencies } from '../construction.ts'
import {
  invocationParts,
  mainConsumption,
  mainInvocation,
  mainPositionOf,
  stepOf,
} from '../identities.ts'
import { consumeModelResult, type ModelResult } from '../model-result.ts'
import { actionOf } from '../tool-calls.ts'
import { readModelDeliveryMaterial } from '../receiving-material.ts'
import { isRecord } from './loop-request.ts'
import { minted } from './requests.ts'

// A model call of a loop execution, named by its call number: the number stands for the step of the current loop.

export type ModelPending = Extract<PendingCall, { kind: 'model' }>
export type ReadyRequest = Extract<Preparation, { kind: 'ready' }>

export const modelPosition = (execution: AgentExecutionId, call: number) =>
  mainPositionOf(execution, stepOf(call))

type Named = Extract<LoopIssueTarget, { kind: 'model' }>['named']

type Purposes = Readonly<{ registered: ModelPending['purpose']; accounted: string }>

function purposesOf(named: Named): Purposes {
  if (named === undefined) return { registered: 'main', accounted: 'main' }
  if (named === 'live') return { registered: 'live', accounted: 'main' }
  return { registered: 'named', accounted: named }
}

export function modelPending(
  tenant: TenantId,
  execution: AgentExecutionId,
  [call, attempt]: readonly [number, number],
  action: ActionId,
  fixed: DurableEvidence,
  named: Named,
): ModelPending {
  const seat = modelSeat(tenant, execution, call, attempt)
  const { registered, accounted } = purposesOf(named)
  const position = { ...seat.position, purpose: accounted }
  return { kind: 'model', purpose: registered, action, ...seat, position, fixed }
}

/** Which attempt a model call is at: one more for each time the Model authoritatively took no call of it. */
export const attemptOf = (view: Pick<LoopRecordView, 'voided'>, call: number): number =>
  view.voided.filter(item => item.call === call && item.cause === 'not-accepted').length

type Proposal = Readonly<{ model: number; action: ActionId }>
type Reply = Readonly<{ actions?: readonly Readonly<{ id: string }>[] }> | null

/** What the latest fed reply of a model proposes under an id: null when that reply has no action of that id. */
function proposalOf(
  view: Pick<LoopRecordView, 'calls'>,
  reply: (call: number) => unknown,
  id: string,
): Proposal | null {
  const fed = [...view.calls]
    .reverse()
    .find(item => item.kind === 'issued' && item.target.kind === 'model' && item.fed)
  if (fed === undefined) return null
  const ordinal = (reply(fed.call) as Reply)?.actions?.findIndex(action => action.id === id) ?? -1
  return ordinal < 0
    ? null
    : { model: fed.call, action: minted(toolActionOf(stepOf(fed.call), ordinal), id) }
}

export function actsOf(
  view: Pick<LoopRecordView, 'calls' | 'acts' | 'voided'>,
  ids: readonly string[],
  reply: (call: number) => unknown,
): Readonly<{ model: number; attempt: number; actions: readonly ActionId[] }> | string {
  const proposals = ids.map(id => proposalOf(view, reply, id))
  const model = proposals[0]?.model
  if (proposals.some(item => item === null || item.model !== model) || model === undefined)
    return 'is not the actions of one reply'
  const actions = proposals.flatMap(item => (item === null ? [] : [item.action]))
  if (new Set(actions).size !== actions.length) return 'names an action twice'
  if (view.acts.some(act => actions.includes(act.action))) return 'acts an action again'
  return { model, attempt: attemptOf(view, model), actions }
}

type Seat = Pick<ModelPending, 'consumption' | 'position' | 'reference'>

/** Where the result of model call k is received: fixed by the tenant, the execution, k and its attempt alone, but for the purpose a named call adds. */
export const modelSeat = (
  tenant: TenantId,
  execution: AgentExecutionId,
  call: number,
  attempt: number,
): Seat => ({
  consumption: mainConsumption(execution, stepOf(call), attempt),
  position: modelPosition(execution, call),
  reference: mainInvocation(tenant, execution, stepOf(call), attempt),
})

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

export type ProposedToolCall = ActionToolCall | UnparsedToolCallPart

const callsOf = (
  blocks: readonly AssistantMessage['blocks'][number][],
): readonly ProposedToolCall[] =>
  blocks.filter(block => block.kind === 'tool_call' || block.kind === 'tool_call_unparsed')

function heldTo(request: LoopData, text: string): Readonly<Record<string, LoopData>> {
  const output = isRecord(request) ? request['output'] : undefined
  if (output === undefined) return {}
  const schema = readOutputSchema(output)
  const value = 'ok' in schema ? outputValueOf(schema.ok, text) : schema
  return 'ok' in value
    ? { value: JSON.parse(JSON.stringify(value.ok)) as LoopData }
    : { unfit: value.failure }
}

/** What the decider hears of a model call: the reply's text and the actions it proposes, or why there is none. */
export function modelAnswer(result: ModelResult, request: LoopData = null): LoopData {
  if (result.kind === 'interrupted')
    return { ok: false, interrupted: true, text: 'the model call was interrupted', actions: [] }
  if (result.kind === 'unusable')
    return { ok: false, text: `the model gave no usable reply (${result.kind})`, actions: [] }
  const blocks = result.reply?.blocks ?? []
  const text = blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')
  const said = {
    ok: true,
    text,
    ...heldTo(request, text),
    actions: callsOf(blocks).map(block => ({
      id: block.callId,
      name: block.name,
      arguments: block.kind === 'tool_call' ? dataOf(block.arguments) : block.raw,
    })),
  }
  if (result.kind === 'reply') return said
  const dropped = result.dropped.map(block => ({ ...block }))
  return { ...said, truncated: true, source: result.source, dropped }
}

type Dependencies<P> = AgentDependencies<P, ContentBlock>
export type ResultReads<P> = Readonly<{
  entries: Pick<Dependencies<P>['entries'], 'receivedOf'>
  materials: Pick<Dependencies<P>['materials'], 'read'>
}>
type At<P> = Access<P> & Readonly<{ execution: AgentExecutionId }>

export async function modelReceived<P>(
  reads: ResultReads<P>,
  at: At<P>,
  pending: Seat,
): Promise<Outcome<ReceivedEntry | null, Failure>> {
  const received = await reads.entries.receivedOf({ ...at, consumption: pending.consumption })
  if ('failure' in received) return received
  const found = received.ok.find(
    entry =>
      entry.delivery.producer === 'model' &&
      entry.delivery.key.kind === 'result' &&
      entry.delivery.key.reference === pending.reference &&
      canonical(entry.consumer) === canonical(pending.position),
  )
  return succeed(found ?? null)
}

export async function modelResultOf<P>(
  reads: ResultReads<P>,
  at: At<P>,
  call: number,
  entry: ReceivedEntry,
): Promise<Outcome<ModelResult, Failure>> {
  const { principal, tenant, execution } = at
  const { material: source, ...expected } = entry
  const material = await reads.materials.read({ principal, tenant, source })
  if ('failure' in material) return material
  const delivery = readModelDeliveryMaterial({ principal, tenant }, material.ok, expected)
  if (delivery?.kind !== 'result') {
    const reason = `the model result of call ${call} is not readable`
    return fail({ kind: 'invalid', field: 'result', reason, disclosed: reason })
  }
  const { call: model } = invocationParts(delivery.key.reference, tenant)
  return consumeModelResult([execution, stepOf(call)], {
    produced: {
      producer: { kind: 'model', call: model },
      version: delivery.key.result,
      delivery: null,
      source: delivery.settlement.source,
    },
    settlement: delivery.settlement,
    parts: delivery.parts,
  })
}

export type ActCall = Readonly<{
  action: ActionId
  act: Action
  original: ProposedToolCall
  effectiveArguments: string
}>

/** The action a model call proposed under this call id: its tool call as the reply holds it, numbered as the current loop numbers it. */
export function proposedAction(result: ModelResult, model: number, id: string): ActCall | null {
  const reply = result.kind === 'reply' || result.kind === 'truncated' ? result.reply : null
  if (reply === null) return null
  const calls = callsOf(reply.blocks)
  const ordinal = calls.findIndex(block => block.callId === id)
  const original = calls[ordinal]
  if (original === undefined) return null
  const action = actionOf(stepOf(model), original, ordinal)
  return { action: action.id, act: action, original, effectiveArguments: action.effectiveArguments }
}

export type AskedIndex = Readonly<{ model: number; attempt: number; id: string }>

export function askedIndex(request: LoopData, index: number): AskedIndex | null {
  const asked = request as Readonly<{ model?: unknown; attempt?: unknown; ids?: unknown }> | null
  const id = Array.isArray(asked?.ids) ? (asked.ids as readonly unknown[])[index] : undefined
  if (typeof asked?.model !== 'number' || typeof asked.attempt !== 'number') return null
  return typeof id === 'string' ? { model: asked.model, attempt: asked.attempt, id } : null
}

export async function askedReply<P>(
  reads: ResultReads<P>,
  at: At<P>,
  { model, attempt }: Pick<AskedIndex, 'model' | 'attempt'>,
): Promise<Outcome<ModelResult | null, Failure>> {
  const entry = await modelReceived(reads, at, modelSeat(at.tenant, at.execution, model, attempt))
  if ('failure' in entry) return entry
  return entry.ok === null ? succeed(null) : modelResultOf(reads, at, model, entry.ok)
}
