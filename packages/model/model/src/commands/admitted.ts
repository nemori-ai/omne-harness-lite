import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  encodeModelInvocationRef,
  type Admission,
  type CallState,
  type ModelCallId,
  type ModelFailure,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import { parseInstant } from '@omne-harness/utc-instant'
import type { Applied, CallDocument } from './types.ts'
import { digest, revision, unavailable } from './value.ts'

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

export const WISH_UNREADABLE: ModelFailure = {
  kind: 'invalid',
  field: 'warmth.until',
  reason: 'instant',
}

/** The wish an admission carries, as the state keeps it; null where its instant cannot be read. Asked again with a later instant, an admission is the one it was. */
export function wishOf(
  warmth: Readonly<{ until: string }> | undefined,
): Readonly<{ warmth?: Readonly<{ until: string }> }> | null {
  if (warmth === undefined) return {}
  return parseInstant(warmth.until).ok ? { warmth: { until: warmth.until } } : null
}

/** A call takes a place in the share while its result is neither acknowledged nor abandoned; its material is cleanup's. */
export function holdsShare(state: CallState): boolean {
  return state.custody.kind === 'producer'
}

/** The refusal of an admission past the tenant's share of results nobody acknowledged yet; null under it. */
export function shareRefusal(
  share: number,
  storage: Readonly<{ held(): number }>,
): ModelFailure | null {
  return storage.held() < share
    ? null
    : unavailable('model-capacity', 'the tenant share is full: unacknowledged results')
}
