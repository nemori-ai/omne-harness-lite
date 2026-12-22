import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  resolveModelInvocationRef,
  type ConsumerRef,
  type ModelCallId,
  type ModelDelivery,
  type ModelDeliveryFailure,
  type ModelResultReceiver,
  type ModelSavedReceipt,
} from '@omne-harness/model-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { WaitRecord } from '@omne-harness/tool-contract'
import { isCallWait } from './bridge.ts'
import { digestOf } from './contract.ts'
import { callCompletion } from './identities.ts'
import { contentOf, lateProductsText, lateText, shownProducts } from './outcome.ts'
import { OWNER } from './protocol.ts'

/** What Tool keeps of the call that made a Model call: whether it ended, and its waits. Null: no such call. */
export type CallWaits =
  | Readonly<{
      kind: 'read'
      value: Readonly<{ settled: boolean; waits: readonly WaitRecord[] }> | null
    }>
  | Readonly<{ kind: 'unavailable' }>

export type SendAnswer = 'sent' | Readonly<{ refused: 'archived' | 'no-such-session' }> | 'unknown'

/** Sends a Model call's result, with the blocks only the person sees, into its session; a request is recalled, not sent twice. */
export interface ModelResultSessions {
  send(
    tenant: TenantId,
    input: Readonly<{
      session: string
      request: string
      text: string
      shown: readonly ContentBlock[]
      wake: boolean
    }>,
  ): Promise<SendAnswer>
}

export type ModelsReceiverInput = Readonly<{
  callOf: (tenant: TenantId, consumer: ConsumerRef) => Promise<CallWaits>
  /** Asks Tool to drive the call: it then reads the outcome through the bridge. */
  schedule: (tenant: TenantId, call: string) => Promise<unknown>
  /** Asked for on every push: absent while no row sends results into sessions. */
  sessions: () => ModelResultSessions | undefined
}>

type Answer = Outcome<ModelSavedReceipt, ModelDeliveryFailure>
type Result = Extract<ModelDelivery, { kind: 'result' }>
type Products = Extract<ModelDelivery, { kind: 'products' }>

const UNAVAILABLE: Answer = fail({ kind: 'unavailable', dependency: OWNER })
const NO_CALL: Answer = fail({
  kind: 'invalid',
  field: 'key',
  reason: 'the reference names no Model call',
})
function sentAnswer(sent: SendAnswer, saved: () => Answer): Answer {
  if (sent === 'sent') return saved()
  if (sent === 'unknown') return fail({ kind: 'outcome-unknown' })
  return sent.refused === 'archived' ? fail({ kind: 'denied' }) : UNAVAILABLE
}
const took = (wait: WaitRecord) => wait.phase === 'closed' && wait.cause === 'continued'
const stopped = (waits: readonly WaitRecord[]) =>
  waits.some(wait => wait.phase === 'closed' && wait.cause === 'cancelled')

function callOf(reference: string, tenant: TenantId): ModelCallId | null {
  const parts = resolveModelInvocationRef(reference, tenant)
  return 'ok' in parts ? parts.ok.call : null
}

/** Where one result of a Model call goes: to the call still waiting for it, else into its session. */
export function createModelsReceiver(input: ModelsReceiverInput): ModelResultReceiver<unknown> {
  const saved = (call: ModelCallId, delivery: Result): Answer =>
    succeed({ key: delivery.key, evidence: callCompletion(call, delivery.key.result) })

  async function intoSession(
    tenant: TenantId,
    call: ModelCallId,
    delivery: Result,
    wake: boolean,
  ): Promise<Answer> {
    const sessions = input.sessions()
    if (sessions === undefined) return UNAVAILABLE
    const { consumer, settlement, parts, key } = delivery
    const text = lateText(
      consumer.position,
      consumer.purpose,
      settlement,
      contentOf(consumer.purpose, parts),
    )
    const request = `model-result/${digestOf([call, key.result])}`
    const shown = consumer.purpose === 'generate' ? shownProducts(parts) : []
    const sent = await sessions
      .send(tenant, { session: consumer.work, request, text, shown, wake })
      .catch(() => 'unknown' as const)
    return sentAnswer(sent, () => saved(call, delivery))
  }

  /** Products come after the result that ended the call, so no wait is left to take them. */
  async function products(tenant: TenantId, delivery: Products): Promise<Answer> {
    const { key, consumer } = delivery
    const call = callOf(key.reference, tenant)
    if (call === null) return NO_CALL
    const sessions = input.sessions()
    if (sessions === undefined) return UNAVAILABLE
    const parts = delivery.products.map(block => ({ kind: 'sealed', trims: [], block }) as const)
    const digest = digestOf([call, key.dispatch, 'products'])
    const record = `model-products/${digest}`
    const text = lateProductsText(consumer.position, parts)
    const shown = shownProducts(parts)
    const sent = await sessions
      .send(tenant, { session: consumer.work, request: record, text, shown, wake: true })
      .catch(() => 'unknown' as const)
    const evidence = { owner: OWNER, record, revision: '1', digest }
    return sentAnswer(sent, () => succeed({ key, evidence }))
  }

  async function result(tenant: TenantId, delivery: Result): Promise<Answer> {
    const call = callOf(delivery.key.reference, tenant)
    if (call === null) return NO_CALL
    const read = await input
      .callOf(tenant, delivery.consumer)
      .catch(() => ({ kind: 'unavailable' }) as const)
    if (read.kind !== 'read') return UNAVAILABLE
    if (read.value === null) return intoSession(tenant, call, delivery, true)
    const waits = read.value.waits.filter(isCallWait)
    if (waits.some(took)) return saved(call, delivery)
    if (read.value.settled) return intoSession(tenant, call, delivery, !stopped(waits))
    await input.schedule(tenant, delivery.consumer.position).catch(() => undefined)
    return UNAVAILABLE
  }

  return {
    async push({ access, delivery }) {
      switch (delivery.kind) {
        case 'result':
          return result(access.tenant, delivery)
        case 'account':
          // The cost stays in the dispatch facts of Model; a Models call keeps no copy of it.
          return succeed({
            key: delivery.key,
            evidence: {
              owner: OWNER,
              record: callOf(delivery.key.reference, access.tenant) ?? 'unknown-call',
              revision: '1',
              digest: digestOf([delivery.key.dispatch, delivery.key.revision]),
            },
          })
        case 'products':
          return products(access.tenant, delivery)
        case 'live':
          return fail({
            kind: 'invalid',
            field: 'kind',
            reason: 'a Models call makes no live call',
          })
      }
    },
  }
}
