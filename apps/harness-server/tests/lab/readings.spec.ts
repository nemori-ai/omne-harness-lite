import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { StorageReadings } from '@omne-harness/sql-contract'
import {
  entryKindsLine,
  stepLine,
  storageLine,
  type ReadingsSource,
} from '../../src/lab/readings.ts'

const COUNTED: StorageReadings = {
  reads: [{ domain: 'session', handler: 'read-history', read: 2, unavailable: 0, cancelled: 0 }],
  commits: [],
  participants: [],
  queries: [],
  syncs: [],
}
const up: ReadingsSource = { read: () => COUNTED }
const down: ReadingsSource = { read: null }

describe('the line a model request leaves in the lab', () => {
  it('numbers the requests from one, and says the bytes and the digest of what was sent', () => {
    const rawBody = '{"model":"m","messages":[{"role":"user","content":"你好"}]}'
    expect(stepLine({ index: 0, rawBody, path: '/api/v1/responses' }, up)).toEqual({
      kind: 'lab-step',
      request: 1,
      path: '/api/v1/responses',
      requestBytes: Buffer.byteLength(rawBody),
      homeBytes: 0,
      requestDigest: `sha256:${createHash('sha256').update(rawBody).digest('hex')}`,
      step: null,
      gatewayMs: 0,
      storage: COUNTED,
    })
    expect(stepLine({ index: 4, rawBody, path: '/p' }, up).request).toBe(5)
    expect(stepLine({ index: 0, rawBody, path: '/p' }, up, 3).step).toBe(3)
    expect(stepLine({ index: 1, rawBody, path: '/p', answeredMs: 12.5 }, up).gatewayMs).toBe(12.5)
  })

  it('says how many of the bytes spell the place the lab runs in, so a count can leave them out', () => {
    const at = (home: string): string =>
      JSON.stringify({ input: [`cwd ${home}/workspace`, `读 ${home}/workspace/a.txt`, 'no path'] })
    const short = '/data/lab/perf-aaaaaa'
    const long = '/data/checkout-with-a-longer-name/lab/perf-bbbbbb'
    const lines = [short, long].map(home =>
      stepLine({ index: 0, rawBody: at(home), path: '/p' }, up, null, home),
    )
    expect(lines[0]!.homeBytes).toBe(2 * Buffer.byteLength(short))
    expect(lines[1]!.homeBytes).toBe(2 * Buffer.byteLength(long))
    expect(lines[1]!.requestBytes).toBeGreaterThan(lines[0]!.requestBytes)
    expect(lines[1]!.requestBytes - lines[1]!.homeBytes).toBe(
      lines[0]!.requestBytes - lines[0]!.homeBytes,
    )
  })

  it('carries no readings while the storage is not up, and says so when asked for them', () => {
    expect(stepLine({ index: 0, rawBody: '{}', path: '/p' }, down).storage).toBeNull()
    expect(storageLine(down)).toEqual({
      kind: 'lab-storage',
      ok: false,
      error: 'the storage is not up',
    })
    expect(storageLine(up)).toEqual({ kind: 'lab-storage', ok: true, storage: COUNTED })
  })
})

describe('the entry kinds the lab tells', () => {
  it('are those the session contract knows, each once, in a fixed order', () => {
    const { kind, kinds } = entryKindsLine()
    expect(kind).toBe('lab-entry-kinds')
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toEqual([...kinds].sort())
    expect(kinds).toEqual(
      expect.arrayContaining(['message.user', 'run.terminal', 'message.compaction']),
    )
    expect(kinds.length).toBeGreaterThan(50)
  })
})
