import { createHash } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
  type Adoption,
  type ConsumerRef,
  type DurableEvidence,
  type ModelCallId,
  type ResultVersion,
} from '@omne-harness/model-contract'
import { OWNER, type CallCommand } from './protocol.ts'

/** The consumer owner of every Model call a Models call makes. */
export const MODELS_CONSUMER = OWNER
export type CallPurpose = CallCommand

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Where a request of a Models call comes from: it is formed from what the agent gave, and nothing else. */
export const MODELS_SOURCE: Adoption = Object.freeze({
  owner: OWNER,
  name: 'call-request',
  revision: '1',
  digest: sha256(`${OWNER}:call-request/1`),
})

function value<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('failure' in decoded) throw new TypeError('a derived identity of a Models call is invalid')
  return decoded.ok
}

/** The identities of the Model call one tool call makes: the same tool call is the same Model call. */
export function identitiesOf(
  tenant: TenantId,
  session: string,
  toolCall: string,
  purpose: CallPurpose,
) {
  const { call, operation, reference } = modelCallOf(tenant, toolCall)
  const consumer: ConsumerRef = {
    owner: MODELS_CONSUMER,
    work: session,
    position: toolCall,
    purpose,
  }
  return { call, operation, consumer, reference }
}

export function modelCallOf(tenant: TenantId, toolCall: string) {
  const encoded = tenantCodec.encode(tenant)
  const tenantText = encoded.ok ? encoded.value : ''
  const key = sha256(`${tenantText}/${toolCall}`).slice(0, 40)
  const call = value(decodeModelCallId(`mcall_models_${key}`))
  const operation = (stage: string) => value(decodeModelOperationId(`mop_models_${key}_${stage}`))
  const reference = value(encodeModelInvocationRef({ tenant, call, admission: operation('admit') }))
  return { call, operation, reference }
}

/** The proof that a settled call was saved by its consumer: it names the call and the version of its result. */
export function callCompletion(call: ModelCallId, result: ResultVersion): DurableEvidence {
  return {
    owner: MODELS_CONSUMER,
    record: call,
    revision: '1',
    digest: sha256(`${call}/${result}`),
  }
}

type Handoff = Readonly<{
  call: ModelCallId
  result: ResultVersion
  consumer: ConsumerRef
  evidence: Readonly<{ kind: string; completion?: DurableEvidence; custody?: DurableEvidence }>
}>

/** Whether an acknowledgement of a Models call carries the proof this member gives for it: the
 * receipt of its receiver (retained) or of a reader that took the result (processed). */
export function verifyModelsHandoff(given: Handoff): DurableEvidence | null {
  if (given.consumer.owner !== MODELS_CONSUMER) return null
  const { kind, completion, custody } = given.evidence
  const proof = kind === 'retained' ? custody : kind === 'processed' ? completion : undefined
  const expected = callCompletion(given.call, given.result)
  return proof !== undefined && JSON.stringify(proof) === JSON.stringify(expected) ? proof : null
}
