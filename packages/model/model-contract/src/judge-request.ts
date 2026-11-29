import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { Access, Admit, FixedModelRequest } from './root.ts'
import { decodeModelCallId, decodeModelOperationId } from './identity-values.ts'
import { InputTree, captureRoot, dataField, freezeTree, rejected } from './input-tree.ts'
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
  }>
const judgedRequests = new WeakSet<object>()

function judged(request: FixedModelRequest): FixedModelRequest {
  judgedRequests.add(freezeTree(request))
  return request
}

const isJudged = (value: unknown): value is FixedModelRequest =>
  typeof value === 'object' && value !== null && judgedRequests.has(value)

export function judgeFixedModelRequest(
  value: unknown,
): Outcome<FixedModelRequest, ModelInputRejection> {
  if (isJudged(value)) return succeed(value)
  const copied = new InputTree().copy(value, '')
  if ('failure' in copied) return copied
  const parsed = requestShape(copied.ok, '')
  return 'failure' in parsed ? parsed : succeed(judged(parsed.ok))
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
function captureAdmitFields(
  value: unknown,
): Outcome<Record<string, PropertyDescriptor>, ModelInputRejection> {
  if (typeof value !== 'object' || value === null) return rejected('', 'type')
  const root = captureRoot(value, admitKeys)
  if ('failure' in root) return root
  const fields: Record<string, PropertyDescriptor> = {}
  for (const key of admitKeys) {
    const captured = dataField(value, key, `/${key}`)
    if ('failure' in captured) return captured
    fields[key] = captured.ok
  }
  return succeed(fields)
}
function copyAdmitPayload(
  fields: Record<string, PropertyDescriptor>,
): Outcome<Record<string, unknown>, ModelInputRejection> {
  const tree = new InputTree(true)
  const payload: Record<string, unknown> = {}
  for (const key of ['call', 'operation', 'request', 'consumer']) {
    const budget = tree.key(key, `/${key}`)
    if (budget) return fail(budget)
    const copied = tree.copy(fields[key]?.value, `/${key}`, 2)
    if ('failure' in copied) return copied
    payload[key] = copied.ok
  }
  return succeed(payload)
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
  const payload = copied.ok
  const call = decodeModelCallId(payload.call)
  if ('failure' in call) return rejected('/call', 'identity')
  const operation = decodeModelOperationId(payload.operation)
  if ('failure' in operation) return rejected('/operation', 'identity')
  if (operation.ok.startsWith('mop_--')) return rejected('/operation', 'reserved')
  const request = requestShape(payload.request, '/request')
  if ('failure' in request) return request
  const consumer = consumerShape(payload.consumer)
  if ('failure' in consumer) return consumer
  return succeed(
    Object.freeze({
      principal,
      tenant,
      call: call.ok,
      operation: operation.ok,
      request: judged(request.ok),
      consumer: freezeTree(consumer.ok),
    }),
  )
}
