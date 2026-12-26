import { packText } from '@omne-harness/sql-contract/worker'
import {
  childrenOf,
  expandContent,
  splitContent,
  SHARED_MEDIA,
  type ContentBlob,
  type StoredContent,
} from '../shared-content.ts'
import { oneRow, packed, rowsOf, text, type Executor } from './support.ts'

const WHOLE = Number.MAX_SAFE_INTEGER

export const BLOB_CACHE_BYTES = 16 * 1024 * 1024
export const BLOB_CACHE_ENTRIES = 512
const BATCH_DIGESTS = 128

type CachedBlob = Readonly<{ content: StoredContent; approxBytes: number }>

/** A bounded cache of rows of `sl_blob`: content addressed, immutable and never pending. */
export class ImmutableBlobCache {
  readonly #entries = new Map<string, CachedBlob>()
  readonly #maxBytes: number
  readonly #maxEntries: number
  #bytes = 0

  constructor(maxBytes = BLOB_CACHE_BYTES, maxEntries = BLOB_CACHE_ENTRIES) {
    this.#maxBytes = maxBytes
    this.#maxEntries = maxEntries
  }

  get bytes(): number {
    return this.#bytes
  }

  get size(): number {
    return this.#entries.size
  }

  get(tenant: string, digest: string): StoredContent | undefined {
    const key = `${tenant}\0${digest}`
    const found = this.#entries.get(key)
    if (found === undefined) return undefined
    this.#entries.delete(key)
    this.#entries.set(key, found)
    return found.content
  }

  put(tenant: string, digest: string, content: StoredContent): void {
    const approxBytes = Buffer.byteLength(content.payload, 'utf8')
    if (!this.#fits(approxBytes)) return
    const key = `${tenant}\0${digest}`
    this.#remove(key)
    this.#entries.set(key, { content: { ...content, digest }, approxBytes })
    this.#bytes += approxBytes
    this.#evict()
  }

  #fits(approxBytes: number): boolean {
    return this.#maxEntries >= 1 && this.#maxBytes >= 1 && approxBytes <= this.#maxBytes
  }

  #remove(key: string): void {
    const before = this.#entries.get(key)
    if (before === undefined) return
    this.#bytes -= before.approxBytes
    this.#entries.delete(key)
  }

  #evict(): void {
    while (this.#entries.size > this.#maxEntries || this.#bytes > this.#maxBytes) {
      const oldest = this.#entries.keys().next()
      if (oldest.done) break
      this.#remove(oldest.value)
    }
  }

  clear(): void {
    this.#entries.clear()
    this.#bytes = 0
  }
}

const sharedCache = new ImmutableBlobCache()
const NOT_KEPT = new ImmutableBlobCache(0, 0)
const withinOneRead = new WeakMap<Executor, ImmutableBlobCache>()

/** A write that rolls back takes its rows with it: what a read sees beside an open write is remembered for that read alone, and a write asks the store each time. */
function cacheOf(port: Executor): ImmutableBlobCache {
  if (port.committed === undefined) return NOT_KEPT
  if (port.committed) return sharedCache
  const held = withinOneRead.get(port) ?? new ImmutableBlobCache()
  withinOneRead.set(port, held)
  return held
}

export function clearSharedBlobCache(): void {
  sharedCache.clear()
}

export function heldShared(port: Executor, tenant: string, digest: string): boolean {
  const row = oneRow(port, 'SELECT pending FROM sl_blob WHERE tenant = ? AND digest = ? LIMIT 1', [
    tenant,
    digest,
  ])
  return row !== undefined && Number(row['pending']) === 0
}

// A settled execution holds no blocks: naming the others lets the key of the table find the digest.
export const DROP_OWN_COPIES = `DELETE FROM er_block WHERE tenant = ? AND digest = ? AND execution IN
  (SELECT execution FROM er_execution WHERE tenant = ? AND settled IS NULL)`

const dropOwnCopies = (port: Executor, tenant: string, digest: string): void => {
  port.execute(DROP_OWN_COPIES, [tenant, digest, tenant])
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
  for (const row of splitContent(blob.payload, blob.media, WHOLE))
    storeSharedRow(port, tenant, row, ahead)
}

function storedOf(digest: string, row: Readonly<Record<string, unknown>>): StoredContent {
  return {
    digest,
    media: text(row['media'] as never),
    size: Number(row['size']),
    payload: packed(row['payload'] as never),
  }
}

export function readSharedRow(
  port: Executor,
  tenant: string,
  digest: string,
): StoredContent | null {
  const cached = cacheOf(port).get(tenant, digest)
  if (cached !== undefined) return cached
  const row = oneRow(
    port,
    'SELECT media, size, payload, pending FROM sl_blob WHERE tenant = ? AND digest = ? LIMIT 1',
    [tenant, digest],
  )
  if (row === undefined) return null
  const stored = storedOf(digest, row)
  if (Number(row['pending']) === 0) cacheOf(port).put(tenant, digest, stored)
  return stored
}

function batchRows(
  port: Executor,
  tenant: string,
  digests: readonly string[],
): ReadonlyMap<string, StoredContent> {
  if (digests.length === 0) return new Map()
  const marks = digests.map(() => '?').join(', ')
  const rows = rowsOf(
    port,
    `SELECT digest, media, size, payload FROM sl_blob
      WHERE tenant = ? AND pending = 0 AND digest IN (${marks}) LIMIT ?`,
    [tenant, ...digests, BigInt(digests.length)],
  )
  const found = new Map<string, StoredContent>()
  for (const row of rows) {
    const digest = text(row['digest'])
    const stored = storedOf(digest, row)
    cacheOf(port).put(tenant, digest, stored)
    found.set(digest, stored)
  }
  return found
}

// Fills the cache for committed rows in batches; a digest not committed is answered by its point read.
export function readSharedBlobs(
  port: Executor,
  tenant: string,
  digests: readonly string[],
): ReadonlyMap<string, StoredContent | null> {
  const result = new Map<string, StoredContent | null>()
  const seen = new Set<string>()
  const pending: string[] = []
  const add = (digest: string): void => {
    if (seen.has(digest)) return
    seen.add(digest)
    const hit = cacheOf(port).get(tenant, digest)
    if (hit === undefined) {
      pending.push(digest)
      return
    }
    result.set(digest, hit)
    if (hit.media === SHARED_MEDIA) for (const child of childrenOf(hit)) add(child.digest)
  }
  for (const digest of digests) add(digest)
  while (pending.length > 0) {
    const chunk = pending.splice(0, BATCH_DIGESTS)
    const found = batchRows(port, tenant, chunk)
    for (const digest of chunk) {
      const row = found.get(digest)
      if (row === undefined) {
        result.set(digest, null)
        continue
      }
      result.set(digest, row)
      if (row.media === SHARED_MEDIA) for (const child of childrenOf(row)) add(child.digest)
    }
  }
  for (const [digest, row] of result)
    if (row === null) result.set(digest, readSharedRow(port, tenant, digest))
  return result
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
