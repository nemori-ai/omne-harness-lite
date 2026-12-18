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

export function heldShared(port: Executor, tenant: string, digest: string): boolean {
  const row = oneRow(port, 'SELECT pending FROM sl_blob WHERE tenant = ? AND digest = ? LIMIT 1', [
    tenant,
    digest,
  ])
  return row !== undefined && Number(row['pending']) === 0
}

const dropOwnCopies = (port: Executor, tenant: string, digest: string): void => {
  port.execute('DELETE FROM er_block WHERE tenant = ? AND digest = ?', [tenant, digest])
}

export function storeSharedRow(
  port: Executor,
  tenant: string,
  row: StoredContent,
  ahead: string | null = null,
): void {
  if (ahead === null) dropOwnCopies(port, tenant, row.digest)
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
    dropOwnCopies(port, tenant, digest)
    for (const child of childrenOf(row)) claim(child.digest)
  }
  for (const digest of digests) claim(digest)
  return [...missing]
}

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

export function sweepPendingContents(port: Executor, tenant: string, generation: string): bigint {
  return port.execute('DELETE FROM sl_blob WHERE tenant = ? AND pending = 1 AND generation <> ?', [
    tenant,
    generation,
  ]).changes
}
