import type {
  Access,
  Action,
  ActionId,
  ActionToolCall,
  AgentExecutionId,
  DurableEvidence,
  Failure,
  LoopData,
  LoopRecordView,
  Material,
  PendingCall,
  Preparation,
  ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import { judgeModelRequest } from '@omne-harness/model-contract/provider'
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
import { json, plain } from '../receiving-values.ts'
import type { LoopToolCall } from './requests.ts'

// A model call of a loop execution, named by its call number: the number stands for the step of the current loop.

export type ModelPending = Extract<PendingCall, { kind: 'model' }>
export type ReadyRequest = Extract<Preparation, { kind: 'ready' }>

export const modelPosition = (execution: AgentExecutionId, call: number) =>
  mainPositionOf(execution, stepOf(call))

export function modelPending(
  tenant: TenantId,
  execution: AgentExecutionId,
  [call, attempt]: readonly [number, number],
  action: ActionId,
  fixed: DurableEvidence,
): ModelPending {
  const seat = modelSeat(tenant, execution, call, attempt)
  return { kind: 'model', purpose: 'main', action, ...seat, fixed }
}

/** Which attempt a model call is at: one more for each time the Model authoritatively took no call of it. */
export const attemptOf = (view: Pick<LoopRecordView, 'voided'>, call: number): number =>
  view.voided.filter(item => item.call === call && item.cause === 'not-accepted').length

const fixedModelRequestSchema = {
  owner: 'agent',
  name: 'fixed-model-request',
  revision: '1',
  digest: 'agent:fixed-model-request/1',
} as const

export const modelRequestMaterial = (
  request: ReadyRequest['request'],
): Extract<Material<ContentBlock>, { kind: 'facts' }> => ({
  kind: 'facts',
  schema: fixedModelRequestSchema,
  value: json(request),
})

export function fixedModelRequestOf(
  material: Material<ContentBlock>,
): ReadyRequest['request'] | null {
  if (
    material.kind !== 'facts' ||
    canonical(material.schema) !== canonical(fixedModelRequestSchema)
  )
    return null
  try {
    const judged = judgeModelRequest('llm', plain(material.value))
    return 'failure' in judged ? null : judged.ok
  } catch {
    return null
  }
}

type Seat = Pick<ModelPending, 'consumption' | 'position' | 'reference'>

/** Where the result of model call k is received: fixed by the tenant, the execution, k and its attempt alone. */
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

/** What the decider hears of a model call: the reply's text and the actions it proposes, or why there is none. */
export function modelAnswer(result: ModelResult): LoopData {
  if (result.kind === 'interrupted')
    return { ok: false, interrupted: true, text: 'the model call was interrupted', actions: [] }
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
  if (delivery?.kind !== 'result')
    return fail({
      kind: 'invalid',
      field: 'result',
      reason: `the model result of call ${call} is not readable`,
    })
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

export type ActCall = LoopToolCall & Readonly<{ action: ActionId; act: Action }>

/** The action a model call proposed under this call id: its tool call as the reply holds it, numbered as the current loop numbers it. */
export function proposedAction(result: ModelResult, model: number, id: string): ActCall | null {
  if (result.kind !== 'reply') return null
  const calls = result.reply.blocks.filter(block => block.kind === 'tool_call')
  const ordinal = calls.findIndex(block => block.callId === id)
  const original = calls[ordinal]
  if (original === undefined) return null
  const action = actionOf(stepOf(model), original, ordinal)
  return { action: action.id, act: action, original, effectiveArguments: action.effectiveArguments }
}

/** Reads back action `index` of a recorded batch: the reply of the model call that proposed it. */
export async function askedAction<P>(
  reads: ResultReads<P>,
  at: At<P>,
  request: LoopData,
  index: number,
): Promise<Outcome<ActCall | null, Failure>> {
  const asked = request as Readonly<{ model?: unknown; attempt?: unknown; ids?: unknown }> | null
  const id = Array.isArray(asked?.ids) ? (asked.ids as readonly unknown[])[index] : undefined
  if (typeof asked?.model !== 'number' || typeof asked.attempt !== 'number') return succeed(null)
  if (typeof id !== 'string') return succeed(null)
  const { model, attempt } = asked as Readonly<{ model: number; attempt: number }>
  const entry = await modelReceived(reads, at, modelSeat(at.tenant, at.execution, model, attempt))
  if ('failure' in entry) return entry
  if (entry.ok === null) return succeed(null)
  const result = await modelResultOf(reads, at, model, entry.ok)
  if ('failure' in result) return result
  return succeed(proposedAction(result.ok, model, id))
}
