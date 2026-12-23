import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import { blobDigest } from '../src/codec.ts'
import { splitContent } from '../src/shared-content.ts'
import { storeExecutionBlock } from '../src/worker/execution-blocks.ts'
import {
  clearSharedBlobCache,
  ImmutableBlobCache,
  readSharedBlob,
  readSharedBlobs,
  readSharedRow,
  storeSharedBlob,
  storeSharedRow,
} from '../src/worker/shared-blobs.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

function counting(port: ReturnType<typeof migratedPort>['port'], committed = true) {
  let selects = 0
  const wrapped = {
    ...port,
    committed,
    execute(sql: string, params: readonly SqlValue[] = []) {
      if (/from sl_blob\b/iu.test(sql)) selects += 1
      return port.execute(sql, params)
    },
  }
  return {
    port: wrapped,
    selects: () => selects,
    reset: () => {
      selects = 0
    },
  }
}

describe('immutable shared blob cache', () => {
  it('reads committed rows in one batch query and fills the cache for segment rows too', () => {
    const { port } = migratedPort()
    const payloads = Array.from({ length: 10 }, (_, index) => `payload-${String(index)}`)
    for (const payload of payloads)
      storeSharedRow(port, 'tenant-a', {
        digest: blobDigest(payload),
        media: 'text/plain',
        size: Buffer.byteLength(payload),
        payload,
      })
    const counted = counting(port)
    clearSharedBlobCache()
    const digests = payloads.map(blobDigest)
    const rows = readSharedBlobs(counted.port, 'tenant-a', digests)
    expect([...rows.keys()]).toEqual(digests)
    expect(rows.get(digests[0] ?? '')?.payload).toBe(payloads[0])
    expect(counted.selects()).toBe(1)
    counted.reset()
    for (const digest of digests)
      expect(readSharedRow(counted.port, 'tenant-a', digest)).not.toBeNull()
    expect(counted.selects()).toBe(0)
  })

  it('batches the child rows of a shared envelope and keeps them cached', () => {
    const { port } = migratedPort()
    const payload = JSON.stringify({ a: 'x'.repeat(200), b: 'y'.repeat(200) })
    const rows = splitContent(payload, 'application/json', 64)
    for (const row of rows) storeSharedRow(port, 'tenant-a', row)
    const envelope = rows.at(-1)!
    expect(rows.length).toBeGreaterThan(2)
    clearSharedBlobCache()
    const counted = counting(port)
    const found = readSharedBlobs(counted.port, 'tenant-a', [envelope.digest])
    expect(found.get(envelope.digest)?.digest).toBe(envelope.digest)
    const afterBatch = counted.selects()
    expect(afterBatch).toBeGreaterThan(1)
    expect(afterBatch).toBeLessThan(rows.length + 1)
    counted.reset()
    expect(readSharedBlob(counted.port, 'tenant-a', envelope.digest)?.payload).toBe(payload)
    for (const row of rows)
      expect(readSharedRow(counted.port, 'tenant-a', row.digest)).not.toBeNull()
    expect(counted.selects()).toBe(0)
  })

  it('never caches a pending row: a discarded or swept one reads as missing afterwards', () => {
    const { port } = migratedPort()
    const payload = 'pending body'
    const row = {
      digest: blobDigest(payload),
      media: 'text/plain',
      size: Buffer.byteLength(payload),
      payload,
    }
    storeSharedRow(port, 'tenant-a', row, 'g1')
    clearSharedBlobCache()
    expect(readSharedRow(port, 'tenant-a', row.digest)?.payload).toBe(payload)
    expect(readSharedBlobs(port, 'tenant-a', [row.digest]).get(row.digest)?.payload).toBe(payload)
    port.execute('DELETE FROM sl_blob WHERE tenant = ? AND digest = ? AND pending = 1', [
      'tenant-a',
      row.digest,
    ])
    expect(readSharedRow(port, 'tenant-a', row.digest)).toBeNull()
    expect(readSharedBlob(port, 'tenant-a', row.digest)).toBeNull()
  })

  it('writes a content again after the write that kept it first rolled back', () => {
    const { db, port } = migratedPort()
    const payload = 'said once, kept by a write that failed'
    const blob = { digest: blobDigest(payload), media: 'text/plain', payload }
    db.exec('BEGIN')
    storeSharedBlob(port, 'tenant-a', blob)
    expect(readSharedBlob(port, 'tenant-a', blob.digest)?.payload).toBe(payload)
    db.exec('ROLLBACK')
    storeExecutionBlock(port, 'tenant-a', 'run-1', blob)
    expect(db.prepare('SELECT count(*) AS kept FROM er_block').get()).toEqual({ kept: 1 })
    expect(readSharedBlob({ ...port, committed: true }, 'tenant-a', blob.digest)).toBeNull()
  })

  it('remembers what it read beside an open write for that read alone', () => {
    const { db, port } = migratedPort()
    const payload = 'read inside the write'
    const blob = { digest: blobDigest(payload), media: 'text/plain', payload }
    db.exec('BEGIN')
    storeSharedBlob(port, 'tenant-a', blob)
    const inside = counting(port, false)
    expect(readSharedBlobs(inside.port, 'tenant-a', [blob.digest]).get(blob.digest)).not.toBeNull()
    expect(readSharedRow(inside.port, 'tenant-a', blob.digest)).not.toBeNull()
    expect(inside.selects()).toBe(1)
    db.exec('ROLLBACK')
    for (const committed of [true, false])
      expect(readSharedRow({ ...port, committed }, 'tenant-a', blob.digest)).toBeNull()
  })

  it('keeps the same digest isolated across tenants', () => {
    const { port } = migratedPort()
    const payload = 'shared text'
    const row = {
      digest: blobDigest(payload),
      media: 'text/plain',
      size: Buffer.byteLength(payload),
      payload,
    }
    storeSharedRow(port, 'tenant-a', row)
    clearSharedBlobCache()
    expect(readSharedRow(port, 'tenant-a', row.digest)?.payload).toBe(payload)
    expect(readSharedRow(port, 'tenant-b', row.digest)).toBeNull()
    expect(readSharedBlobs(port, 'tenant-b', [row.digest]).get(row.digest)).toBeNull()
    expect(readSharedRow(port, 'tenant-a', row.digest)?.payload).toBe(payload)
  })

  it('evicts least recently used entries and never stores an oversized one', () => {
    const cache = new ImmutableBlobCache(10, 2)
    const row = (digest: string, payload: string) => ({
      digest,
      media: 'text/plain',
      size: payload.length,
      payload,
    })
    cache.put('t', 'a', row('a', '1234'))
    cache.put('t', 'b', row('b', '5678'))
    expect(cache.get('t', 'a')?.payload).toBe('1234')
    cache.put('t', 'c', row('c', '90'))
    expect(cache.get('t', 'b')).toBeUndefined()
    expect(cache.get('t', 'a')?.payload).toBe('1234')
    expect(cache.size).toBe(2)
    const big = new ImmutableBlobCache(3, 2)
    big.put('t', 'big', row('big', '1234'))
    expect(big.get('t', 'big')).toBeUndefined()
    expect(big.bytes).toBe(0)
    const exact = new ImmutableBlobCache(4, 1)
    exact.put('t', 'a', row('a', '1234'))
    expect(exact.get('t', 'a')?.payload).toBe('1234')
    exact.put('t', 'b', row('b', '56'))
    expect(exact.get('t', 'a')).toBeUndefined()
    expect(exact.get('t', 'b')?.payload).toBe('56')
    const none = new ImmutableBlobCache(0, 0)
    none.put('t', 'a', row('a', ''))
    expect(none.size).toBe(0)
    expect(none.bytes).toBe(0)
    none.put('t', 'a', row('a', 'x'))
    expect(none.size).toBe(0)
  })
})
