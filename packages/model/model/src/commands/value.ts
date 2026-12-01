import { createHash, randomUUID } from 'node:crypto'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelOperationId,
  decodeOutputCursor,
  decodeResultVersion,
  decodeRevision,
  type DurableEvidence,
  type ModelFailure,
  type Revision,
} from '@omne-harness/model-contract'
import {
  decodeReadId,
  isJudgedModelRequest,
  type ActorRef,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import type { FixedModelRequest, MaterializationReceipt } from '@omne-harness/model-contract'
import type { Outcome } from '@omne-harness/operation-result'

export function take<T, F>(result: Outcome<T, F>): T {
  if ('ok' in result) return result.ok
  throw new TypeError('invalid internally generated Model identity')
}
export function tenantKey(tenant: TenantId): string | ModelFailure {
  const text = tenantCodec.encode(tenant)
  return text.ok ? text.value : { kind: 'denied', action: 'tenant' }
}
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return JSON.stringify(value)
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value)
  if (Array.isArray(value)) return canonicalArray(value)
  if (typeof value === 'object' && value !== null) return canonicalObject(value)
  throw new TypeError('Model values must be finite data')
}
function canonicalArray(value: readonly unknown[]): string {
  const entries: string[] = []
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) throw new TypeError('Model arrays must be dense')
    entries.push(canonical(value[index]))
  }
  return `[${entries.join(',')}]`
}
function member(value: object, key: string): string {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (descriptor === undefined || !('value' in descriptor))
    throw new TypeError('Model values must be data')
  return `${JSON.stringify(key)}:${canonical(descriptor.value)}`
}

const COMMA: DigestPiece = Object.freeze({ key: Object.freeze({}), text: () => ',' })

type Split = Readonly<{ head: string; pieces: readonly DigestPiece[]; tail: string }>
const splits = new WeakMap<object, Split | null>()

// A judged request is its members before the messages, the messages, and the members after them.
// The split is made once; its text and its digest are both taken from it.
function splitOf(request: object): Split | null {
  const known = splits.get(request)
  if (known !== undefined) return known
  const messages: unknown = Object.hasOwn(request, 'messages')
    ? Reflect.get(request, 'messages')
    : undefined
  if (!Array.isArray(messages)) {
    splits.set(request, null)
    return null
  }
  const keys = Object.keys(request).sort()
  const at = keys.indexOf('messages')
  const made: Split | null =
    at === -1
      ? null
      : {
          head: `{${keys
            .slice(0, at)
            .map(key => `${member(request, key)},`)
            .join('')}"messages":[`,
          pieces: messages.flatMap((message: unknown, index): DigestPiece[] => {
            if (typeof message !== 'object' || message === null)
              throw new TypeError('a judged request holds its messages as objects')
            const piece = { key: message, text: () => canonical(message) }
            return index === 0 ? [piece] : [COMMA, piece]
          }),
          tail: `]${keys
            .slice(at + 1)
            .map(key => `,${member(request, key)}`)
            .join('')}}`,
        }
  splits.set(request, made)
  return made
}

const judgedTexts = new WeakMap<object, string>()
function canonicalObject(value: object): string {
  const known = judgedTexts.get(value)
  if (known !== undefined) return known
  const split = isJudgedModelRequest(value) ? splitOf(value) : null
  const text =
    split === null
      ? `{${Object.keys(value)
          .sort()
          .map(key => member(value, key))
          .join(',')}}`
      : `${split.head}${split.pieces.map(piece => piece.text()).join('')}${split.tail}`
  if (isJudgedModelRequest(value)) judgedTexts.set(value, text)
  return text
}

// A later request of the same session adds messages, so it is hashed from where the last one
// ended; the digest is that of the whole text.
const progress = new WeakMap<object, DigestState>()

function splitDigest(split: Split): string {
  const first = split.pieces[0]?.key
  const done = digestText(split, 'hex', first === undefined ? null : (progress.get(first) ?? null))
  if (first !== undefined) progress.set(first, done.state)
  return done.digest
}
const judgedDigests = new WeakMap<object, string>()
export function digest(value: unknown): string {
  if (!isJudgedModelRequest(value))
    return createHash('sha256').update(canonical(value)).digest('hex')
  const known = judgedDigests.get(value)
  if (known !== undefined) return known
  const split = splitOf(value)
  const made =
    split === null
      ? createHash('sha256').update(canonical(value)).digest('hex')
      : splitDigest(split)
  judgedDigests.set(value, made)
  return made
}
export function writeFingerprint(fields: unknown): string {
  const named =
    typeof fields === 'object' && fields !== null && !Array.isArray(fields)
      ? Object.fromEntries(
          Object.entries(fields).map(([key, value]) => [
            key,
            isJudgedModelRequest(value) ? { judged: digest(value) } : value,
          ]),
        )
      : fields
  return digest({ version: 2, fields: named })
}
export function modelRequestDigest(request: FixedModelRequest): string {
  return digest(request)
}
export type MaterializationDescriptionInput = Pick<
  SendDemand<unknown>,
  'tenant' | 'call' | 'execution' | 'dispatch' | 'supplier' | 'consumer' | 'initiator'
> &
  Readonly<{ requestDigest: string; receipt: MaterializationReceipt }>
export function describeModelMaterialization(
  input: MaterializationDescriptionInput,
): Readonly<{ requestDigest: string; receiptDigest: string; source: DurableEvidence }> {
  const tenant = tenantKey(input.tenant)
  if (typeof tenant !== 'string') throw new TypeError('invalid materialization tenant')
  const executionTenant = tenantKey(input.execution.tenant)
  if (typeof executionTenant !== 'string') throw new TypeError('invalid execution tenant')
  const source = {
    owner: 'model',
    record: JSON.stringify([tenant, input.call, input.dispatch]),
    revision: '1',
    digest: digest({
      tenant,
      call: input.call,
      execution: { ...input.execution, tenant: executionTenant },
      dispatch: input.dispatch,
      supplier: input.supplier,
      request: input.requestDigest,
      consumer: input.consumer,
      initiator: input.initiator,
      receipt: input.receipt,
    }),
  }
  const checked = checkedEvidence({ ok: source })
  if ('failure' in checked)
    throw new RangeError('materialization evidence exceeds encoded byte limit')
  return {
    requestDigest: input.requestDigest,
    receiptDigest: digest(input.receipt),
    source: checked.ok,
  }
}
export function revision(text = '0') {
  if (BigInt(text) > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('memory Model revision limit')
  return take(decodeRevision(text))
}
export function nextRevision(current: Revision) {
  return revision(String(BigInt(current) + 1n))
}
export function cursor(text = '0') {
  if (BigInt(text) > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError('memory Model cursor limit')
  return take(decodeOutputCursor(text))
}
export function operation() {
  return take(decodeModelOperationId(`mop_${randomUUID()}`))
}
export function readId() {
  return take(decodeReadId(`mread_${randomUUID()}`))
}
export function resultVersion() {
  return take(decodeResultVersion(`mrver_${randomUUID()}`))
}
export function invalid(field: string, reason: string): ModelFailure {
  return { kind: 'invalid', field, reason }
}
export function unavailable(dependency: string, diagnostic: string): ModelFailure {
  return { kind: 'unavailable', dependency, diagnostic }
}
export function decimal(value: string, positive = false): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && (!positive || value !== '0')
}
export function positiveLimit(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new RangeError(`${field} must be a positive safe integer`)
}

export function checkedOutcome<T>(result: Outcome<T, ModelFailure>): Outcome<T, ModelFailure> {
  if (typeof result !== 'object' || result === null || 'ok' in result === 'failure' in result)
    throw new TypeError('memory Model adapters must return a synchronous Outcome')
  return result
}

export function checkedActor(
  result: Outcome<ActorRef, ModelFailure>,
): Outcome<ActorRef, ModelFailure> {
  const outcome = checkedOutcome(result)
  if (
    'ok' in outcome &&
    (!outcome.ok ||
      typeof outcome.ok !== 'object' ||
      ![outcome.ok.owner, outcome.ok.subject, outcome.ok.revision].every(
        value => typeof value === 'string' && value.length > 0,
      ))
  )
    throw new TypeError('memory Model authority must return an ActorRef')
  if ('ok' in outcome && Buffer.byteLength(canonical(outcome.ok), 'utf8') > 4096)
    return { failure: invalid('actor', 'encoded-byte-limit') }
  return outcome
}
const MAX_EVIDENCE_BYTES = 4096
export function checkedEvidence(
  result: Outcome<DurableEvidence, ModelFailure>,
): Outcome<DurableEvidence, ModelFailure> {
  const outcome = checkedOutcome(result)
  if (
    'ok' in outcome &&
    (!outcome.ok ||
      typeof outcome.ok !== 'object' ||
      ![outcome.ok.owner, outcome.ok.record, outcome.ok.revision, outcome.ok.digest].every(
        value => typeof value === 'string' && value.length > 0,
      ))
  )
    throw new TypeError('memory Model evidence must return a bound evidence record')
  if ('ok' in outcome && Buffer.byteLength(canonical(outcome.ok), 'utf8') > MAX_EVIDENCE_BYTES)
    return { failure: invalid('evidence', 'encoded-byte-limit') }
  return outcome
}
