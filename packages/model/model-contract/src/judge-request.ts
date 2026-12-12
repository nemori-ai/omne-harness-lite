import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { Access, Admit, FixedModelRequest } from './root.ts'
import { decodeModelCallId, decodeModelOperationId } from './identity-values.ts'
import {
  InputTree,
  captureRoot,
  dataField,
  freezeTree,
  isJudgedTree,
  rejected,
  rememberJudged,
  type TreeUsage,
} from './input-tree.ts'
import { consumerShape, requestShape } from './request-shape.ts'
export { MODEL_INPUT_LIMITS } from './input-tree.ts'

export type ModelInputRejection = Readonly<{
  field: string
  reason:
    | 'type'
    | 'missing'
    | 'unknown-field'
    | 'accessor'
    | 'non-enumerable'
    | 'symbol-key'
    | 'prototype'
    | 'sparse'
    | 'cycle'
    | 'unreadable'
    | 'budget-nodes'
    | 'budget-depth'
    | 'budget-string'
    | 'budget-strings'
    | 'budget-array'
    | 'budget-members'
    | 'budget-key'
    | 'identity'
    | 'reserved'
    | 'value'
    | 'range'
    | 'duplicate'
    | 'selection'
    | 'adoption'
    | 'content'
    | 'message'
    | 'json'
    | 'integer'
}>
export type ModelAdmitCandidate<P> = Access<P> &
  Readonly<{
    call: unknown
    operation: unknown
    request: unknown
    consumer: unknown
    warmth?: unknown
  }>
/** Whether this very object is a request the judge gave back: it is frozen all the way down. */
export const isJudgedModelRequest = (value: unknown): value is FixedModelRequest =>
  isJudgedTree(value)

export function judgeFixedModelRequest(
  value: unknown,
): Outcome<FixedModelRequest, ModelInputRejection> {
  if (isJudgedModelRequest(value)) return succeed(value)
  const taken = new InputTree().take(value, '')
  if ('failure' in taken) return taken
  const parsed = requestShape(taken.ok.value, '')
  return 'failure' in parsed ? parsed : succeed(rememberJudged(parsed.ok, taken.ok.usage))
}

const UNMEASURED: TreeUsage = Object.freeze({ nodes: Infinity, strings: Infinity, depth: Infinity })

/** A request read back from text this side stored after judging it. The text is parsed and shaped; the hardened copy and the budget were the business of the admission. */
export function judgeStoredModelRequest(
  text: string,
): Outcome<FixedModelRequest, ModelInputRejection> {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return rejected('', 'json')
  }
  const shaped = requestShape(parsed, '')
  return 'failure' in shaped ? shaped : succeed(rememberJudged(shaped.ok, UNMEASURED))
}

/** Judges a request that must be of one model kind; a request of another kind is refused at its kind. */
export function judgeModelRequest<K extends FixedModelRequest['kind']>(
  kind: K,
  value: unknown,
): Outcome<Extract<FixedModelRequest, { kind: K }>, ModelInputRejection> {
  const judged = judgeFixedModelRequest(value)
  if ('failure' in judged) return judged
  const request = judged.ok
  return isRequestOf(request, kind) ? succeed(request) : rejected('/kind', 'value')
}

function isRequestOf<K extends FixedModelRequest['kind']>(
  request: FixedModelRequest,
  kind: K,
): request is Extract<FixedModelRequest, { kind: K }> {
  return request.kind === kind
}

const admitKeys = ['principal', 'tenant', 'call', 'operation', 'request', 'consumer']
const WARMTH = 'warmth'
function warmthShape(value: unknown): Outcome<Admit<never>['warmth'], ModelInputRejection> {
  if (value === undefined) return succeed(undefined)
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return rejected('/warmth', 'type')
  const keys = Object.keys(value)
  const until: unknown = Reflect.get(value, 'until')
  if (keys.length !== 1 || typeof until !== 'string' || until.length === 0 || until.length > 64)
    return rejected('/warmth/until', 'type')
  return succeed(Object.freeze({ until }))
}
function captureAdmitFields(
  value: unknown,
): Outcome<Record<string, PropertyDescriptor>, ModelInputRejection> {
  if (typeof value !== 'object' || value === null) return rejected('', 'type')
  // The wish for warmth may be left out: an admission that gives none is whole.
  const root = captureRoot(value, admitKeys, [WARMTH])
  if ('failure' in root) return root
  const fields: Record<string, PropertyDescriptor> = {}
  for (const key of [...admitKeys, ...root.ok]) {
    const captured = dataField(value, key, `/${key}`)
    if ('failure' in captured) return captured
    fields[key] = captured.ok
  }
  return succeed(fields)
}
type AdmitPayload = Readonly<{
  fields: Record<string, unknown>
  request: Readonly<{ usage: TreeUsage }>
}>
function copyAdmitPayload(
  fields: Record<string, PropertyDescriptor>,
): Outcome<AdmitPayload, ModelInputRejection> {
  const tree = new InputTree(true)
  const payload: Record<string, unknown> = {}
  let request: AdmitPayload['request'] | undefined
  const copied = ['call', 'operation', 'request', 'consumer', ...(WARMTH in fields ? [WARMTH] : [])]
  for (const key of copied) {
    const budget = tree.key(key, `/${key}`)
    if (budget) return fail(budget)
    const taken = tree.take(fields[key]?.value, `/${key}`, 2)
    if ('failure' in taken) return taken
    payload[key] = taken.ok.value
    if (key === 'request') request = taken.ok
  }
  return request === undefined
    ? rejected('/request', 'missing')
    : succeed({ fields: payload, request })
}

export function judgeAdmit<P>(
  value: ModelAdmitCandidate<P>,
): Outcome<Admit<P>, ModelInputRejection> {
  const captured = captureAdmitFields(value)
  if ('failure' in captured) return captured
  const fields = captured.ok
  const principal: P = fields.principal?.value
  const tenant: ModelAdmitCandidate<P>['tenant'] = fields.tenant?.value
  if (!tenantCodec.encode(tenant).ok) return rejected('/tenant', 'identity')
  const copied = copyAdmitPayload(fields)
  if ('failure' in copied) return copied
  const payload = copied.ok.fields
  const call = decodeModelCallId(payload.call)
  if ('failure' in call) return rejected('/call', 'identity')
  const operation = decodeModelOperationId(payload.operation)
  if ('failure' in operation) return rejected('/operation', 'identity')
  if (operation.ok.startsWith('mop_--')) return rejected('/operation', 'reserved')
  const request = admittedRequest(payload.request, copied.ok.request.usage)
  if ('failure' in request) return request
  const consumer = consumerShape(payload.consumer)
  if ('failure' in consumer) return consumer
  const warmth = warmthShape(payload[WARMTH])
  if ('failure' in warmth) return warmth
  return succeed(
    Object.freeze({
      principal,
      tenant,
      call: call.ok,
      operation: operation.ok,
      request: request.ok,
      consumer: freezeTree(consumer.ok),
      ...(warmth.ok === undefined ? {} : { warmth: warmth.ok }),
    }),
  )
}

function admittedRequest(
  request: unknown,
  usage: TreeUsage,
): Outcome<FixedModelRequest, ModelInputRejection> {
  if (isJudgedModelRequest(request)) return succeed(request)
  const shaped = requestShape(request, '/request')
  return 'failure' in shaped ? shaped : succeed(rememberJudged(shaped.ok, usage))
}
