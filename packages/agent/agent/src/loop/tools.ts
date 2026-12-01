import { createHash } from 'node:crypto'
import {
  type Access,
  type Action,
  type ActionBatch,
  type ActionId,
  type ActionSlot,
  type ActionBatchId,
  type ActionToolCall,
  type AdmissionDecision,
  type Adoption,
  type AgentCheckpoint,
  type AgentExecutionId,
  type Authority,
  type ConsumerRef,
  type DecisionCardDraft,
  type DenialCategory,
  type DurableEvidence,
  type Failure,
  type Material,
  type PendingCall,
  type Waiting,
  type ProducedResult,
  type ReceivedEntry,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  type ToolCallId,
  type ToolInvokeOutcome,
  type ToolInvokeRequest,
  type ToolDelivery,
} from '@omne-harness/tool-contract'
import { judgeToolInvokeRequest } from '@omne-harness/tool-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentDependencies } from '../construction.ts'
import { canonical } from '../canonical.ts'
import { agentEvidence, toolConsumption, type Message } from '../identities.ts'
import {
  argumentsText,
  fixedRequestOf,
  slotOf,
  toolConsumer,
  toolPlaceholderProduced,
  toolRequestMaterial,
  type AssociatedToolCall,
  type HandBack,
} from '../tool-calls.ts'
import { localFailure } from './node-failure.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'

type Ports<P> = Pick<AgentDependencies<P, ContentBlock>, 'admission' | 'toolRequests' | 'materials'>

export const toolCallAnswerSchema = {
  owner: 'agent',
  name: 'tool-call-answer',
  revision: '1',
  digest: 'agent:tool-call-answer/1',
} as const

export type ToolAdmission =
  | Readonly<{ kind: 'judged'; action: Action }>
  | Readonly<{ kind: 'denied'; action: Action; category: DenialCategory }>
  | Readonly<{
      kind: 'allowed'
      action: Action
      evidence: DurableEvidence
      request: ToolInvokeRequest
      notice?: string
      concurrent?: true
    }>
  | Readonly<{ kind: 'asked'; action: Action; card: DecisionCardDraft; evidence: DurableEvidence }>
  | Readonly<{ kind: 'unavailable'; owner: string; diagnostic: string }>
  | Readonly<{ kind: 'refused'; owner: string; diagnostic: string }>

const judged = (action: Action): Outcome<ToolAdmission, Failure> =>
  succeed({ kind: 'judged', action })

const unavailableAdmission = (owner: string, diagnostic: string): Outcome<ToolAdmission, Failure> =>
  succeed({ kind: 'unavailable', owner, diagnostic })

function notAnswered(owner: string, failure: Failure): Outcome<ToolAdmission, Failure> {
  if (failure.kind === 'unavailable') return unavailableAdmission(failure.owner, failure.diagnostic)
  if (failure.kind === 'denied')
    return succeed({ kind: 'refused', owner, diagnostic: `denied ${failure.action}` })
  return fail(failure)
}

const noticed = (notice: string | undefined): Readonly<{ notice?: string }> =>
  notice === undefined ? {} : { notice }

const beside = (concurrent: boolean | undefined): Readonly<{ concurrent?: true }> =>
  concurrent === true ? { concurrent: true } : {}

function notAllowed(
  action: Action,
  decision: Exclude<AdmissionDecision, { kind: 'allow' }>,
): Outcome<ToolAdmission, Failure> {
  if (decision.kind === 'deny')
    return succeed({
      kind: 'denied',
      action: {
        ...action,
        judgment: { kind: 'denied', evidence: decision.evidence, ...noticed(decision.notice) },
      },
      category: decision.category,
    })
  if (decision.kind === 'unavailable')
    return unavailableAdmission('agentActionAdmission', decision.diagnostic)
  if (decision.kind === 'undecidable')
    return succeed({
      kind: 'refused',
      owner: 'agentActionAdmission',
      diagnostic: decision.diagnostic,
    })
  return succeed({ kind: 'asked', action, card: decision.card, evidence: decision.evidence })
}

export async function admitToolAction<P>(
  ports: Ports<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  advance: Authority,
  action: Action,
  original: ActionToolCall,
  handBack: HandBack | null,
  batch?: Readonly<{ id: ActionBatchId; pass: string }>,
): Promise<Outcome<ToolAdmission, Failure>> {
  if (action.judgment.kind !== 'pending') return judged(action)
  if (original.callId !== action.original.callId)
    return fail({ kind: 'invalid', field: 'original', reason: 'not the tool call of the action' })
  if (ports.toolRequests === undefined)
    return succeed({
      kind: 'refused',
      owner: 'agentToolRequests',
      diagnostic: 'trusted Tool request source is not assembled',
    })
  const input = {
    ...access,
    execution,
    action: action.id,
    original,
    effectiveArguments: action.effectiveArguments,
    consumer: toolConsumer(execution, action),
  }
  const described = await ports.toolRequests.describe(input)
  if ('failure' in described) return notAnswered('agentToolRequests', described.failure)
  if (described.ok.kind === 'answered')
    return answered(ports, access, execution, action, described.ok.text)
  const definition = described.ok.definition.adoption
  const { concurrent } = described.ok
  const admitted = await ports.admission.admit({
    ...input,
    advance,
    passage: action.judgment.passage,
    definition,
    permissions: [],
    decision: handBack,
    ...(batch === undefined ? {} : { batch }),
  })
  if ('failure' in admitted) return notAnswered('agentActionAdmission', admitted.failure)
  if (admitted.ok.kind !== 'allow') return notAllowed(action, admitted.ok)
  const prepared = await ports.toolRequests.prepare({ ...input, definition })
  if ('failure' in prepared) return notAnswered('agentToolRequests', prepared.failure)
  const request = checkedRequest(prepared.ok, definition, input.consumer, action, original)
  if ('failure' in request) return request
  return succeed({
    kind: 'allowed',
    action,
    evidence: admitted.ok.evidence,
    request: request.ok,
    ...noticed(admitted.ok.notice),
    ...beside(concurrent),
  })
}

async function answered<P>(
  ports: Ports<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  action: Action,
  text: string,
): Promise<Outcome<ToolAdmission, Failure>> {
  const stored = await ports.materials.preserve({
    ...access,
    execution,
    identity: `${execution}/${action.id}/answer/${createHash('sha256').update(text).digest('hex')}`,
    consumer: toolConsumer(execution, action),
    value: { kind: 'facts', schema: toolCallAnswerSchema, value: { kind: 'string', value: text } },
  })
  if ('failure' in stored) return stored
  const evidence = agentEvidence(`${execution}/${action.id}/answered`, stored.ok)
  return judged({ ...action, judgment: { kind: 'denied', evidence, answer: stored.ok } })
}

export function toolCallAnswerOf(material: Material<ContentBlock>): string | null {
  if (material.kind !== 'facts' || canonical(material.schema) !== canonical(toolCallAnswerSchema))
    return null
  return material.value.kind === 'string' ? material.value.value : null
}

export async function preserveAllowedRequest<P>(
  ports: Ports<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  allowed: Extract<ToolAdmission, { kind: 'allowed' }>,
  scopeBudget: number,
): Promise<Outcome<Action, Failure>> {
  const { action, evidence } = allowed
  const request = { ...allowed.request, limits: { ...allowed.request.limits, scopeBudget } }
  const stored = await ports.materials.preserve({
    ...access,
    execution,
    identity: `${execution}/${action.id}/request`,
    consumer: request.consumer,
    value: toolRequestMaterial(request),
    readers: 'until-release',
  })
  if ('failure' in stored) return stored
  return succeed({
    ...action,
    judgment: {
      kind: 'allowed',
      evidence,
      request: stored.ok,
      ...noticed(allowed.notice),
      ...beside(allowed.concurrent),
    },
  })
}

function uncheckedRecord(execution: AgentExecutionId, batch: ActionBatch): string {
  return `${execution}/${batch.id}/admission-unavailable`
}

export function deniedUnchecked(
  execution: AgentExecutionId,
  batch: ActionBatch,
  action: Action,
): boolean {
  return (
    action.judgment.kind === 'denied' &&
    action.judgment.evidence.record === uncheckedRecord(execution, batch)
  )
}

export function deniedForRefusedAdmission(
  execution: AgentExecutionId,
  batch: ActionBatch,
  cause: Extract<ToolAdmission, { kind: 'refused' }>,
  judged: readonly Readonly<{ action: Action }>[],
): readonly Action[] {
  const evidence = agentEvidence(uncheckedRecord(execution, batch), {
    owner: cause.owner,
    diagnostic: cause.diagnostic,
  })
  const actions = [...judged.map(answer => answer.action), ...batch.actions.slice(judged.length)]
  return actions.map(action =>
    action.judgment.kind === 'denied'
      ? action
      : { ...action, judgment: { kind: 'denied', evidence } },
  )
}

function checkedRequest(
  prepared: ToolInvokeRequest,
  definition: Adoption,
  consumer: ConsumerRef,
  action: Action,
  original: ActionToolCall,
): Outcome<ToolInvokeRequest, Failure> {
  const checked = judgeToolInvokeRequest(prepared)
  if ('failure' in checked)
    return fail({
      kind: 'invalid',
      field: `toolRequests.${checked.failure.field}`,
      reason: checked.failure.reason,
    })
  const request = checked.ok
  const same =
    canonical(request.availability.definition) === canonical(definition) &&
    canonical(request.consumer) === canonical(consumer) &&
    request.arguments.original === argumentsText(original.arguments) &&
    request.arguments.effective === action.effectiveArguments
  if (!same)
    return fail({
      kind: 'invalid',
      field: 'toolRequests',
      reason: 'request does not match the admitted action',
    })
  return succeed(request)
}

export function toolIntentOf(
  execution: AgentExecutionId,
  action: Action,
): Outcome<PendingCall, Failure> {
  if (action.judgment.kind !== 'allowed')
    return fail({ kind: 'invalid', field: 'action', reason: 'not allowed' })
  return succeed({
    kind: 'tool',
    purpose: 'action',
    association: 'intent',
    action: action.id,
    consumption: toolConsumption(execution, action.id),
    position: toolConsumer(execution, action),
    fixed: action.judgment.request,
  })
}

export async function sentToolRequest<P>(
  ports: Readonly<{ materials: Pick<Ports<P>['materials'], 'read'> }>,
  access: Access<P>,
  execution: AgentExecutionId,
  action: Action,
  barrier: DurableEvidence,
): Promise<Outcome<ToolInvokeRequest, Failure>> {
  if (action.judgment.kind !== 'allowed')
    return fail({ kind: 'invalid', field: 'action', reason: 'not allowed' })
  const read = await ports.materials.read({ ...access, source: action.judgment.request })
  if ('failure' in read) return read
  const request = fixedRequestOf(read.ok)
  if (
    request === null ||
    canonical(request.consumer) !== canonical(toolConsumer(execution, action)) ||
    request.arguments.effective !== action.effectiveArguments
  )
    return fail({
      kind: 'invalid',
      field: 'judgment.request',
      reason: 'not the fixed request of the action',
    })
  return succeed({ ...request, batchDecision: barrier })
}

export const associationOf = (
  invoked: Extract<ToolInvokeOutcome, { kind: 'accepted' | 'commit-unknown' }>,
): Pick<AssociatedToolCall, 'reference' | 'acceptance'> => ({
  reference: invoked.reference,
  acceptance: invoked.kind === 'accepted' ? 'accepted' : 'unknown',
})

export function toolCall(action: Action): AssociatedToolCall | null {
  const pending = action.call
  return pending?.kind === 'tool' && pending.association === 'associated' ? pending : null
}

/** The allowed actions to send now, in order: each goes once every allowed action before it has its slot filled or runs beside it (AG-33). */
export function sendable(batch: ActionBatch, unaccepted: ReadonlySet<ActionId>): readonly Action[] {
  const ready: Action[] = []
  let earlierOpen = false
  for (const action of batch.actions) {
    if (action.judgment.kind !== 'allowed') continue
    const slot = slotOf(batch, action.id)
    if (slot !== undefined && slot.kind !== 'dispatched') continue
    const together = action.judgment.concurrent === true
    const unsent = slot === undefined || unaccepted.has(action.id)
    if (unsent && (together || !earlierOpen)) ready.push(action)
    if (!together) break
    earlierOpen = true
  }
  return ready
}

export function openToolCalls(batch: ActionBatch): readonly PendingCall[] {
  return batch.actions.flatMap(action => {
    const slot = slotOf(batch, action.id)
    return action.call !== null && (slot === undefined || slot.kind === 'dispatched')
      ? [action.call]
      : []
  })
}

export function producerWaits(calls: readonly PendingCall[]): Waiting[] {
  return calls.map(pending => ({ kind: 'producer', pending }))
}

type ReturnKind = 'result' | 'placeholder'
type ToolReturn<K extends ReturnKind> = Extract<ToolDelivery<ContentBlock>, { kind: K }>

export type ReceivedToolDelivery<K extends ReturnKind> = Readonly<{
  entry: ReceivedEntry
  delivery: ToolReturn<K>
  pending: AssociatedToolCall
}>

/** The first kept entry of the call, trying the kinds in order: a placeholder before a result. */
export function toolReceivedOf(
  received: readonly ReceivedEntry[],
  pending: AssociatedToolCall,
  kinds: readonly ReturnKind[],
): ReceivedEntry | undefined {
  const of = (kind: ReturnKind) =>
    received.find(
      entry =>
        entry.delivery.producer === 'tool' &&
        entry.delivery.key.kind === kind &&
        entry.delivery.key.reference === pending.reference &&
        entry.consumption === pending.consumption &&
        canonical(entry.consumer) === canonical(pending.position),
    )
  return kinds.map(of).find(entry => entry !== undefined)
}

export function isToolReturnOf<K extends ReturnKind>(
  delivery: ToolDelivery<ContentBlock> | null | undefined,
  kinds: readonly K[],
  entry: ReceivedEntry,
): delivery is ToolReturn<K> {
  return (
    delivery != null &&
    delivery.kind === entry.delivery.key.kind &&
    (kinds as readonly string[]).includes(delivery.kind)
  )
}

export const RETURN_KINDS = ['placeholder', 'result'] as const

type DeliveryPorts<P> = Pick<AgentDependencies<P, ContentBlock>, 'entries' | 'materials'>

/** The kept delivery of the action's call, of one of the kinds and checked against its binding; null when none is kept. */
export async function toolDeliveryOf<P, K extends ReturnKind>(
  ports: DeliveryPorts<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  action: Action,
  kinds: readonly K[],
): Promise<Outcome<ReceivedToolDelivery<K> | null, Failure>> {
  const pending = toolCall(action)
  if (pending === null) return succeed(null)
  const consumption = pending.consumption
  const received = await ports.entries.receivedOf({ ...access, execution, consumption })
  if ('failure' in received) return received
  const found = toolReceivedOf(received.ok, pending, kinds)
  if (found === undefined) return succeed(null)
  const { material: source, ...expected } = found
  const material = await ports.materials.read({ ...access, source })
  if ('failure' in material) return material
  const delivery = readToolDeliveryMaterial(access, material.ok, expected)
  if (!isToolReturnOf(delivery, kinds, found))
    return fail({
      kind: 'invalid',
      field: 'received.material',
      reason: 'invalid schema or original binding',
    })
  return succeed({ entry: found, delivery, pending })
}

/** Whether a call the batch still waits on already has its placeholder or result kept. */
export async function anyToolReceived<P>(
  ports: DeliveryPorts<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  batch: ActionBatch,
): Promise<Outcome<boolean, Failure>> {
  for (const action of batch.actions) {
    if (slotOf(batch, action.id)?.kind !== 'dispatched') continue
    const received = await toolDeliveryOf(ports, access, execution, action, RETURN_KINDS)
    if ('failure' in received) return received
    if (received.ok !== null) return succeed(true)
  }
  return succeed(false)
}

/** The slot a kept placeholder or result fills, and the produced result it records. */
export function receivedSlot(
  action: ActionId,
  call: ToolCallId,
  { entry, delivery }: ReceivedToolDelivery<ReturnKind>,
): Readonly<{ slot: ActionSlot; result: ProducedResult }> {
  const common = { action, each: null, candidateDigest: null, handoff: null }
  if (delivery.kind === 'placeholder') {
    const result = toolPlaceholderProduced(call, delivery)
    const slot = {
      ...common,
      kind: 'background',
      placeholder: result,
      confirmation: entry.material,
    }
    return { slot: slot as ActionSlot, result }
  }
  const result = toolProduced(call, delivery)
  const { terminal } = delivery
  return {
    slot: {
      ...common,
      kind: 'result',
      result,
      terminal,
      custody: entry.material,
      completion: null,
    },
    result,
  }
}

/** A slot that T2 passes with no conclusions, or null when it is not ready to pass. */
export function passingSlot(slot: ActionSlot | undefined): ActionSlot | null {
  if (slot?.kind === 'background') return slot.candidateDigest === null ? slot : null
  if (slot === undefined || slot.each !== null) return null
  return slot.kind === 'denied' || slot.kind === 'result' ? { ...slot, each: [] } : null
}

export function toolProduced(
  call: ToolCallId,
  delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>,
): ProducedResult {
  return {
    producer: { kind: 'tool', call },
    version: delivery.key.result,
    delivery: delivery.delivery,
    source: delivery.source,
  }
}

export function refusedTool(
  at: Pick<AgentCheckpoint, 'step' | 'calls' | 'voided'>,
  action: ActionId,
  basis: DurableEvidence,
): Pick<AgentCheckpoint, 'calls' | 'voided'> {
  const record = { kind: 'tool' as const, step: at.step, action, cause: 'not-accepted' as const }
  return {
    calls: at.calls.filter(call => call.kind !== 'tool' || call.action !== action),
    voided: [...at.voided, { ...record, basis }],
  }
}

export function dispatchedSlot(action: Action) {
  return {
    kind: 'dispatched' as const,
    action: action.id,
    each: null,
    candidateDigest: null,
    handoff: null,
  }
}

export function deniedSlot(action: Action, evidence: DurableEvidence) {
  return {
    kind: 'denied' as const,
    action: action.id,
    evidence,
    each: null,
    candidateDigest: null,
    handoff: null,
  }
}

export function candidateDigest(message: Message): string {
  return `sha256:${createHash('sha256').update(canonical(message)).digest('hex')}`
}

export type AdmittedAction = Extract<ToolAdmission, { kind: 'judged' | 'allowed' }>

export async function preserveAllowed<P>(
  ports: Ports<P>,
  access: Access<P>,
  execution: AgentExecutionId,
  answers: readonly AdmittedAction[],
  scopeBudget: number | undefined,
): Promise<Outcome<Action[], Failure>> {
  const actions: Action[] = []
  for (const answer of answers) {
    if (answer.kind === 'judged') {
      actions.push(answer.action)
      continue
    }
    if (scopeBudget === undefined)
      return fail(
        localFailure('invariant', {
          kind: 'unavailable' as const,
          owner: '@omne-harness/agent',
          diagnostic: 'toolConcurrency is unavailable',
        }),
      )
    const preserved = await preserveAllowedRequest(ports, access, execution, answer, scopeBudget)
    if ('failure' in preserved) return preserved
    actions.push(preserved.ok)
  }
  return succeed(actions)
}
