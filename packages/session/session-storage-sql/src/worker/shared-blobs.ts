import { packText } from '@omne-harness/sql-contract/worker'
import { blobDigest } from '../codec.ts'
import {
  childrenOf,
  expandContent,
  SHARED_MEDIA,
  splitContent,
  type ContentBlob,
  type StoredContent,
} from '../shared-content.ts'
import { oneRow, packed, text, type Executor } from './support.ts'

const WHOLE = Number.MAX_SAFE_INTEGER

/**
 * Stores one row of shared content; a row that is there stays as it is. A row written ahead of the
 * record that names it carries the writer generation and awaits that record; a row written with
 * its record awaits nothing, and ends the wait of a row that was there.
 */
export function storeSharedRow(
  port: Executor,
  tenant: string,
  row: StoredContent,
  ahead: string | null = null,
): void {
  port.execute(
    `INSERT INTO sl_blob (tenant, digest, media, size, payload, pending, generation)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant, digest) DO ${
        ahead === null ? 'UPDATE SET pending = 0, generation = NULL WHERE pending = 1' : 'NOTHING'
      }`,
    [
      tenant,
      row.digest,
      row.media,
      BigInt(row.size),
      packText(row.payload),
      ahead === null ? 0n : 1n,
      ahead,
    ],
  )
}

export function storeSharedBlob(
  port: Executor,
  tenant: string,
  blob: ContentBlob,
  ahead: string | null = null,
): void {
  if (blobDigest(blob.payload) !== blob.digest) throw new TypeError('content digest differs')
  for (const row of splitContent(blob.payload, blob.media, WHOLE))
    storeSharedRow(port, tenant, row, ahead)
}

export function readSharedRow(
  port: Executor,
  tenant: string,
  digest: string,
): StoredContent | null {
  const row = oneRow(
    port,
    'SELECT media, size, payload FROM sl_blob WHERE tenant = ? AND digest = ? LIMIT 1',
    [tenant, digest],
  )
  return row === undefined
    ? null
    : {
        digest,
        media: text(row['media']),
        size: Number(row['size']),
        payload: packed(row['payload']),
      }
}

function expanded(port: Executor, tenant: string, row: StoredContent) {
  return expandContent(row, child => {
    const found = readSharedRow(port, tenant, child)
    if (found === null) throw new TypeError('the shared content is missing a segment')
    return found
  })
}

export function readSharedBlob(port: Executor, tenant: string, digest: string): ContentBlob | null {
  const row = readSharedRow(port, tenant, digest)
  return row === null ? null : { digest, ...expanded(port, tenant, row) }
}

/**
 * Stores an envelope row once every child it names is there and they join to its digest and size;
 * answers the children that are not there, and stores nothing then.
 */
export function storeSharedEnvelope(
  port: Executor,
  tenant: string,
  row: StoredContent,
  ahead: string | null,
): readonly string[] {
  if (row.media !== SHARED_MEDIA) throw new TypeError('the row is not an envelope')
  const missing = childrenOf(row)
    .map(child => child.digest)
    .filter(digest => readSharedRow(port, tenant, digest) === null)
  if (missing.length > 0) return [...new Set(missing)]
  expanded(port, tenant, row)
  storeSharedRow(port, tenant, row, ahead)
  return []
}

/**
 * A record names these contents: each is there with every content it names, and none of them
 * awaits a record any longer. Answers the digests that are not there.
 */
export function claimSharedContents(
  port: Executor,
  tenant: string,
  digests: readonly string[],
): readonly string[] {
  const missing = new Set<string>()
  const seen = new Set<string>()
  const claim = (digest: string): void => {
    if (seen.has(digest)) return
    seen.add(digest)
    const row = readSharedRow(port, tenant, digest)
    if (row === null) {
      missing.add(digest)
      return
    }
    port.execute(
      'UPDATE sl_blob SET pending = 0, generation = NULL WHERE tenant = ? AND digest = ? AND pending = 1',
      [tenant, digest],
    )
    for (const child of childrenOf(row)) claim(child.digest)
  }
  for (const digest of digests) claim(digest)
  return [...missing]
}

/** Deletes those of the contents that still await a record. */
export function discardPendingContents(
  port: Executor,
  tenant: string,
  digests: readonly string[],
): void {
  for (const digest of digests)
    port.execute('DELETE FROM sl_blob WHERE tenant = ? AND digest = ? AND pending = 1', [
      tenant,
      digest,
    ])
}

/** Deletes the contents another writer generation left awaiting a record. */
export function sweepPendingContents(port: Executor, tenant: string, generation: string): bigint {
  return port.execute('DELETE FROM sl_blob WHERE tenant = ? AND pending = 1 AND generation <> ?', [
    tenant,
    generation,
  ]).changes
}
