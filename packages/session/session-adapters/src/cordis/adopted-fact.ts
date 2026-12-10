import { createHash } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { resolveModelInvocationRef } from '@omne-harness/model-contract'
import {
  decodeCommitOrder,
  decodeFixedRequestRecord,
  type AdoptedRequestFact,
  type ContextTarget,
  type Coverage,
  type InvalidReason,
  type SourceRead,
} from '@omne-harness/request-context-contract'
import type { SessionAdoptedRequest } from '@omne-harness/session-cordis-contract'
import { canonical, isKept, keep } from '../testing/canonical.ts'

const coverageDigests = new WeakMap<object, string>()

function coverageDigest(coverage: Coverage): string {
  const known = coverageDigests.get(coverage)
  if (known !== undefined) return known
  const made = createHash('sha256').update(canonical(coverage)).digest('base64url')
  if (isKept(coverage)) coverageDigests.set(coverage, made)
  return made
}

type Decoded = ReturnType<typeof decodeFixedRequestRecord>
const decodedRecords = new WeakMap<object, Decoded>()

function decodedRecord(record: unknown): Decoded {
  if (typeof record !== 'object' || record === null || !isKept(record))
    return decodeFixedRequestRecord(record)
  const known = decodedRecords.get(record)
  if (known !== undefined) return known
  const made = keep(decodeFixedRequestRecord(record))
  decodedRecords.set(record, made)
  return made
}

export function tenantText(tenant: unknown): string | undefined {
  try {
    const encoded = tenantCodec.encode(tenant as TenantId)
    return encoded.ok ? encoded.value : undefined
  } catch {
    return undefined
  }
}

export type AdoptedFrom = 'own' | 'inherited'

/** The digest the record of a saved request names its two layers by; null when it names none. */
export function layersNamedBy(saved: SessionAdoptedRequest): string | null {
  const decoded = decodedRecord(saved.record)
  return 'failure' in decoded ? null : (decoded.ok.layers ?? null)
}

const invalid = (reason: InvalidReason) => ({ kind: 'invalid', field: 'adopted', reason }) as const

/** The fact of a request the session adopted, or one adopted in the session it was forked from. */
export function adoptedFactOf(
  at: Readonly<{ tenant: string; target: ContextTarget }>,
  saved: SessionAdoptedRequest,
  from: AdoptedFrom,
):
  | SourceRead<AdoptedRequestFact>
  | Readonly<{ kind: 'other-scope' }>
  | Readonly<{ kind: 'defect'; diagnostic: string }> {
  const decoded = decodedRecord(saved.record)
  if ('failure' in decoded) return invalid('unsupported-format')
  const record = decoded.ok
  if (tenantText(record.target.tenant) !== at.tenant) return { kind: 'denied' }
  if (from === 'own' && record.target.scope.ref !== at.target.scope.ref)
    return { kind: 'other-scope' }
  if (saved.coverage === null || coverageDigest(record.coverage) !== saved.coverage.digest)
    return invalid('source-evidence-conflict')
  const invocation = resolveModelInvocationRef(saved.reference, at.target.tenant)
  if ('failure' in invocation) return invalid('source-evidence-conflict')
  const order = decodeCommitOrder(saved.order)
  if ('failure' in order)
    return { kind: 'defect', diagnostic: 'the adoption order is not a commit order' }
  const call = { tenant: at.target.tenant, call: invocation.ok.call }
  return {
    kind: 'value',
    value: {
      coverage: record.coverage,
      target: at.target,
      call,
      candidate: record.candidate,
      order: order.ok,
      committed: saved.fixed,
      ...(from === 'inherited' ? { inherited: true as const } : {}),
      // The record holds the basis the candidate was built on; the adoption names its call.
      continuation:
        record.continuation === null || from === 'inherited'
          ? null
          : { ...record.continuation, call, fixed: saved.fixed },
    },
  }
}
