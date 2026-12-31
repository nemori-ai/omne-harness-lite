import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { StorageReadings } from '@omne-harness/sql-contract'
import {
  cacheReasonsLine,
  entryKindsLine,
  everyStorage,
  stepLine,
  stepReadings,
  storageLine,
  withStatementReadings,
  type ReadingsSource,
} from '../../src/lab/readings.ts'
import { applyOperatorOps } from '../../src/plugin-tree.ts'
import type { OperatorOp, RowId, TreeRow } from '../../src/types.ts'
import { readFileSync } from 'node:fs'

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

  it('carries the shape of the request on the wire when it is given one, and no such member otherwise', () => {
    const wire = { tokens: 900, tools: 100, fixed: 300, marked: 850, best: 300 }
    expect(stepLine({ index: 0, rawBody: '{}', path: '/p', wire }, up).wire).toEqual(wire)
    expect('wire' in stepLine({ index: 0, rawBody: '{}', path: '/p' }, up)).toBe(false)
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

  it('reads the storage for a step line only in a run that reads those counts', async () => {
    let asked = 0
    const read = (): Promise<StorageReadings> => {
      asked += 1
      return Promise.resolve(COUNTED)
    }
    expect(await stepReadings(true, read)()).toEqual(COUNTED)
    expect(asked).toBe(1)
    expect(await stepReadings(false, read)()).toBeNull()
    expect(asked).toBe(1)
  })

  it('adds up what every process of a daemon counted, and says which one did not answer', () => {
    const worker: StorageReadings = {
      reads: [],
      commits: [
        {
          domain: 'session/t/s',
          committed: 3,
          operations: 5,
          recalled: 0,
          rolledBack: 0,
          unknown: 0,
          conflicted: 0,
          rejected: 0,
          bytes: 10,
        },
      ],
      participants: [],
      queries: [],
      syncs: [{ domain: 'session/t/s', synced: 2, failed: 0 }],
      statements: [],
      writers: [{ domain: 'session/t/s', opened: 2, yielded: 1, idled: 0, marked: 0 }],
      readers: [{ domain: 'tenant/t', opened: 3, stayed: 2 }],
    }
    expect(
      everyStorage([storageLine(up), { kind: 'lab-storage', ok: true, storage: worker }]),
    ).toEqual({
      kind: 'lab-storage',
      ok: true,
      storage: {
        reads: COUNTED.reads,
        commits: worker.commits,
        participants: [],
        queries: [],
        syncs: worker.syncs,
        statements: [],
        writers: worker.writers,
        readers: worker.readers,
      },
    })
    expect(everyStorage([storageLine(up), undefined])).toEqual({
      kind: 'lab-storage',
      ok: false,
      error: 'process 2 of the daemon did not answer',
    })
    expect(everyStorage([storageLine(up), storageLine(down)])).toEqual(storageLine(down))
  })

  it('reports statements only when some process counted them', () => {
    const plain = COUNTED
    const line = { kind: 'lab-storage', ok: true, storage: plain } as const
    const summed = everyStorage([line, line])
    expect(summed).toMatchObject({ kind: 'lab-storage', ok: true })
    expect('statements' in (summed as { storage: object }).storage).toBe(false)
    const mixed = everyStorage([line, { ...line, storage: { ...plain, statements: [] } }])
    expect('statements' in (mixed as { storage: object }).storage).toBe(true)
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

describe('the reasons the lab tells for a request to read less of the cache', () => {
  it('are those the product can give: what a caller declares, what Model does itself, another effort, and a lifetime run out', () => {
    expect(cacheReasonsLine()).toEqual({
      kind: 'lab-cache-reasons',
      reasons: [
        'none',
        'system-prompt',
        'tool-set',
        'compaction',
        'extension',
        'withdrawn',
        'media-heard',
        'media-omitted',
        'replay-dropped',
        'effort-changed',
        'expired',
      ],
    })
  })
})

describe('the lab tells its storage to count statements', () => {
  it('turns the switch on in the storage row of the release distribution and leaves every other row alone', () => {
    const release = JSON.parse(
      readFileSync(new URL('../../config/serve.distribution.json', import.meta.url), 'utf8'),
    ) as { rows: readonly { id: string; config?: object }[] }
    const rows = (withStatementReadings({ distribution: release }).distribution as typeof release)
      .rows
    const storage = rows.find(row => row.id === 'storage')
    const before = release.rows.find(row => row.id === 'storage')
    expect(storage?.config).toEqual({ ...before?.config, statementReadings: true })
    expect(rows.filter(row => row.id !== 'storage')).toEqual(
      release.rows.filter(row => row.id !== 'storage'),
    )
    expect(before?.config).not.toHaveProperty('statementReadings')
  })

  it('gives a storage row without a config one with only the switch', () => {
    const distribution = { rows: [{ id: 'storage', plugin: 'storageRow' }, 'other'] }
    expect(withStatementReadings({ distribution }).distribution).toEqual({
      rows: [{ id: 'storage', plugin: 'storageRow', config: { statementReadings: true } }, 'other'],
    })
  })

  it('leaves what is malformed as it came, for the tree to refuse', () => {
    const rows = [
      null,
      'storage',
      { id: 'storage', config: 'x' },
      { id: 'storage', config: [1] },
      { id: 'storage', config: null },
    ]
    const ops = [
      null,
      { kind: 'disable', id: 'storage' },
      { kind: 'replace', id: 'storage', config: 7 },
    ]
    for (const inputs of [
      { distribution: { rows } },
      { distribution: { rows: 'x' } },
      { distribution: 'x', operator: { ops } },
      { distribution: { rows: [] }, operator: {} },
      { distribution: { rows: [] }, operator: { ops: 'x' } },
      { distribution: null, operator: null },
    ])
      expect(withStatementReadings(inputs)).toStrictEqual(inputs)
  })

  it('keeps the switch on in the config the storage runs with when the operator layer replaces it whole', () => {
    const release = JSON.parse(
      readFileSync(new URL('../../config/serve.distribution.json', import.meta.url), 'utf8'),
    ) as { rows: readonly TreeRow[] }
    const storageConfig = { storageRoot: '/state/storage', maxWorkers: 16 }
    const ops: readonly OperatorOp[] = [
      { kind: 'replace', id: 'storage' as RowId, config: storageConfig },
      { kind: 'replace', id: 'telemetry' as RowId, config: { budgets: {} } },
    ]
    const counted = withStatementReadings({ distribution: release, operator: { ops } })
    const resolved = applyOperatorOps(
      (counted.distribution as typeof release).rows,
      (counted.operator as { ops: readonly OperatorOp[] }).ops,
    )
    const config = (id: string) => resolved.rows.find(row => row.id === id)?.config
    expect(config('storage')).toEqual({ ...storageConfig, statementReadings: true })
    expect(config('telemetry')).toEqual({ budgets: {} })
    expect(storageConfig).not.toHaveProperty('statementReadings')
  })
})
