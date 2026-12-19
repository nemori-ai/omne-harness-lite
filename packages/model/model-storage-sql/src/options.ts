import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import type { CallViewBounds } from './call-view.ts'
import { CALL_READ_MAX_OUTPUT_BYTES, REQUEST_READ_MAX_OUTPUT_BYTES } from './reads.ts'

export const BODY_READ_RESERVE_BYTES = 64 * 1024
export const CALL_READ_RESERVE_BYTES = 1024 * 1024
export const DEFAULT_ATTEMPT_LIMIT = 8
export const DEFAULT_UNRESOLVED_LIMIT = 1024
const MAX_ATTEMPT_LIMIT = 64

export type ModelStorageLimits = Readonly<{
  tenantResults: number
  requestChunkBytes: number
  requestChunkGraceMs?: number
}>

export const DEFAULT_REQUEST_CHUNK_GRACE_MS = 10 * 60 * 1000

export type SqlModelStorageOptions = Readonly<{
  storage: SqlStorage
  domains: TenantDomainLookup
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  limits: ModelStorageLimits
  /** The execution slot this storage is the writer of; the share is granted to it. */
  slot?: string
  attemptLimit?: number
  unresolvedLimit?: number
  callView?: CallViewBounds
  clock?: () => number
}>

export const DIGEST = /^[0-9a-f]{64}$/

function positive(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new RangeError(`${name} is not a positive safe integer`)
}

export function checkOptions(options: SqlModelStorageOptions): Readonly<{
  rounds: number
  unresolved: number
  slot: string
}> {
  const { limits, combination } = options
  positive(limits.tenantResults, 'tenantResults')
  positive(limits.requestChunkBytes, 'requestChunkBytes')
  if (limits.requestChunkGraceMs !== undefined)
    positive(limits.requestChunkGraceMs, 'requestChunkGraceMs')
  if (limits.requestChunkBytes + BODY_READ_RESERVE_BYTES > REQUEST_READ_MAX_OUTPUT_BYTES)
    throw new RangeError('requestChunkBytes exceeds what one model.request read can carry')
  if (limits.requestChunkBytes + CALL_READ_RESERVE_BYTES > CALL_READ_MAX_OUTPUT_BYTES)
    throw new RangeError('requestChunkBytes exceeds what one model.call read can carry')
  if (typeof combination.combinationVersion !== 'string' || combination.combinationVersion === '')
    throw new TypeError('combinationVersion is empty')
  if (!DIGEST.test(combination.manifestDigest))
    throw new TypeError('manifestDigest is not a lowercase SHA-256')
  const rounds = options.attemptLimit ?? DEFAULT_ATTEMPT_LIMIT
  positive(rounds, 'attemptLimit')
  if (rounds > MAX_ATTEMPT_LIMIT) throw new RangeError('attemptLimit is above 64')
  const unresolved = options.unresolvedLimit ?? DEFAULT_UNRESOLVED_LIMIT
  positive(unresolved, 'unresolvedLimit')
  const slot = options.slot ?? 'local'
  if (typeof slot !== 'string' || slot === '' || slot.length > 64)
    throw new TypeError('slot is not a bounded name')
  return { rounds, unresolved, slot }
}
