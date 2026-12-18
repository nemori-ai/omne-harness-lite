import { packText } from '@omne-harness/sql-contract/worker'
import { blobDigest } from '../codec.ts'
import {
  childrenOf,
  expandContent,
  type ContentBlob,
  type StoredContent,
} from '../shared-content.ts'
import { heldShared, readSharedBlob, readSharedRow } from './shared-blobs.ts'
import { oneRow, packed, text, type Executor } from './support.ts'

function storeRow(port: Executor, tenant: string, execution: string, row: StoredContent): void {
  if (heldShared(port, tenant, row.digest)) return
  port.execute(
    'INSERT OR IGNORE INTO er_block (tenant, execution, digest, media, size, payload) VALUES (?, ?, ?, ?, ?, ?)',
    [tenant, execution, row.digest, row.media, BigInt(row.size), packText(row.payload)],
  )
}

export function storeExecutionBlock(
  port: Executor,
  tenant: string,
  execution: string,
  blob: ContentBlob,
): void {
  if (blobDigest(blob.payload) !== blob.digest) throw new TypeError('content digest differs')
  storeRow(port, tenant, execution, { ...blob, size: Buffer.byteLength(blob.payload) })
}

function readRow(
  port: Executor,
  tenant: string,
  execution: string,
  digest: string,
): StoredContent | null {
  const row = oneRow(
    port,
    'SELECT media, size, payload FROM er_block WHERE tenant = ? AND execution = ? AND digest = ? LIMIT 1',
    [tenant, execution, digest],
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

const childOf =
  (port: Executor, tenant: string, execution: string) =>
  (digest: string): StoredContent => {
    const found = readRow(port, tenant, execution, digest) ?? readSharedRow(port, tenant, digest)
    if (found === null) throw new TypeError('the execution block is missing a segment')
    return found
  }

export function storeExecutionEnvelope(
  port: Executor,
  tenant: string,
  execution: string,
  row: StoredContent,
): readonly string[] {
  const missing = childrenOf(row)
    .map(child => child.digest)
    .filter(
      digest =>
        readRow(port, tenant, execution, digest) === null &&
        readSharedRow(port, tenant, digest) === null,
    )
  if (missing.length > 0) return [...new Set(missing)]
  expandContent(row, childOf(port, tenant, execution))
  storeRow(port, tenant, execution, row)
  return []
}

function readExecutionBlock(
  port: Executor,
  tenant: string,
  execution: string,
  digest: string,
): ContentBlob | null {
  const row = readRow(port, tenant, execution, digest)
  return row === null ? null : { digest, ...expandContent(row, childOf(port, tenant, execution)) }
}

export function readBlock(
  port: Executor,
  tenant: string,
  execution: string | null,
  digest: string,
): ContentBlob | null {
  const own = execution === null ? null : readExecutionBlock(port, tenant, execution, digest)
  return own ?? readSharedBlob(port, tenant, digest)
}
