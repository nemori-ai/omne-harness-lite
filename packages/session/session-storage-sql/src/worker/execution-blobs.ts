import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantReply } from '@omne-harness/sql-contract/worker'
import { tenantCodec } from '@omne-harness/legal-identity'
import { blobDigest, decodeValue } from '../codec.ts'
import { SHARED_MEDIA } from '../shared-content.ts'
import { storeExecutionBlock } from './execution-blocks.ts'
import { discardPendingContents, storeSharedBlob, storeSharedEnvelope } from './shared-blobs.ts'
import type { Executor } from './support.ts'

type Json = Readonly<{ readonly [key: string]: JsonValue }>

const isJson = (value: JsonValue | undefined): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: JsonValue | undefined): value is string =>
  typeof value === 'string' && value !== ''

/** A block of a publication: a content whole, or a row of shared content as it is stored (an envelope with its size). */
export type Blob = Readonly<{
  digest: string
  media: string
  payload: string
  shared: boolean
  size: number | null
}>

export function parseBlob(item: Json): Blob | null {
  const { digest, media, payload, shared, size } = item
  if (
    !isText(digest) ||
    !isText(media) ||
    typeof payload !== 'string' ||
    (shared !== undefined && typeof shared !== 'boolean')
  )
    return null
  if (media === SHARED_MEDIA)
    return shared === true && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0
      ? { digest, media, payload, shared, size }
      : null
  return size === undefined && blobDigest(payload) === digest
    ? { digest, media, payload, shared: shared === true, size: null }
    : null
}

export const contentMissing = (missing: readonly string[]): ParticipantReply => ({
  kind: 'conflict',
  basis: { kind: 'content', missing: [...new Set(missing)] },
})

/** Stores the blocks; answers the contents an envelope among them names that are not there. */
export function storeBlobs(
  port: Executor,
  tenant: string,
  execution: string | null,
  blobs: readonly Blob[],
  ahead: string | null = null,
): readonly string[] {
  const missing: string[] = []
  for (const { shared, size, ...blob } of blobs)
    if (size !== null) missing.push(...storeSharedEnvelope(port, tenant, { ...blob, size }, ahead))
    else if (shared || execution === null) storeSharedBlob(port, tenant, blob, ahead)
    else storeExecutionBlock(port, tenant, execution, blob)
  return missing
}

export function tenantOf(raw: JsonValue | undefined): string | null {
  try {
    const encoded = tenantCodec.encode(decodeValue(raw ?? null) as never)
    return encoded.ok ? encoded.value : null
  } catch {
    return null
  }
}

const unsupported = (reason: string): ParticipantReply => ({
  kind: 'unsupported',
  basis: { reason },
})

/**
 * Blocks written on their own. With a writer generation they are written ahead of the record that
 * will name them and await it; without one the commit itself is their record.
 */
export function storeBlobsAhead(port: Executor, raw: JsonValue | undefined): ParticipantReply {
  const tenant = isJson(raw) ? tenantOf(raw['tenant']) : null
  const list = isJson(raw) && Array.isArray(raw['blobs']) ? raw['blobs'].map(parsed) : null
  const execution = isJson(raw) ? (raw['execution'] ?? null) : null
  const generation = isJson(raw) ? (raw['generation'] ?? null) : null
  if (
    tenant === null ||
    list === null ||
    list.length === 0 ||
    list.includes(null) ||
    !(execution === null || isText(execution)) ||
    !(generation === null || isText(generation))
  )
    return unsupported('the blocks are malformed')
  const blobs = list as readonly Blob[]
  const missing = storeBlobs(port, tenant, execution, blobs, generation)
  return missing.length > 0
    ? contentMissing(missing)
    : { kind: 'participated', response: { stored: blobs.map(blob => blob.digest) } }
}

const parsed = (item: JsonValue): Blob | null => (isJson(item) ? parseBlob(item) : null)

/** The record these contents were written ahead of did not commit: those still awaiting one go. */
export function discardBlobs(port: Executor, raw: JsonValue | undefined): ParticipantReply {
  const tenant = isJson(raw) ? tenantOf(raw['tenant']) : null
  const digests = isJson(raw) ? raw['digests'] : undefined
  if (tenant === null || !Array.isArray(digests) || !digests.every(isText))
    return unsupported('the discard is malformed')
  discardPendingContents(port, tenant, digests)
  return { kind: 'participated', response: {} }
}
