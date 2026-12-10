import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  encodeModelInvocationRef,
  type Admission,
  type ModelCallId,
  type ModelFailure,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type { Applied, CallDocument } from './types.ts'
import { digest, revision } from './value.ts'

type Admitting = Readonly<{
  tenant: TenantId
  call: ModelCallId
  operation: ModelOperationId
  request: unknown
  consumer: unknown
}>

/** Admit sent to a call that has a record: the same admission is recognised by the record. */
export function admittedAgain(
  record: CallDocument,
  input: Admitting,
): Outcome<Applied<Admission>, ModelFailure> {
  const { tenant, call, operation } = input
  const same =
    record.admission === operation &&
    record.requestDigest === digest(input.request) &&
    digest(record.state.consumer) === digest(input.consumer)
  const reference = same ? encodeModelInvocationRef({ tenant, call, admission: operation }) : null
  if (reference === null || 'failure' in reference)
    return { failure: { kind: 'conflict', operation, revision: record.state.revision } }
  const admission = { call, revision: revision('1'), recovered: false, reference: reference.ok }
  return {
    ok: { value: { ...admission, recovered: true }, receipt: { kind: 'admit', admission } },
  }
}
