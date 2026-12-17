import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  callKeptWarmMigration,
  dispatchFactEffortMigration,
  dispatchFactsMigration,
  modelMigration,
  requestChunkMigration,
} from '@omne-harness/model-storage-sql'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { chunkDigest } from '../src/body-facts.ts'
import participant from '../src/commit.ts'
import { StoredChunks } from '../src/request-body.ts'

function database() {
  const db = new DatabaseSync(':memory:')
  const port = {
    execute(sql: string, params: readonly unknown[]) {
      const statement = db.prepare(sql)
      statement.setReadBigInts(true)
      const bound = params as SQLInputValue[]
      if (/^\s*(SELECT|WITH)/iu.test(sql)) {
        const rows = statement.all(...bound)
        const columns = rows[0] === undefined ? [] : Object.keys(rows[0])
        return {
          columns,
          rows: rows.map(row => columns.map(name => row[name] ?? null)),
          changes: 0n,
          lastInsertRowid: null,
        }
      }
      const result = statement.run(...bound)
      return { columns: [], rows: [], changes: BigInt(result.changes), lastInsertRowid: null }
    },
  } as unknown as ParticipantPort
  for (const migration of [
    modelMigration,
    dispatchFactsMigration,
    dispatchFactEffortMigration,
    requestChunkMigration,
    callKeptWarmMigration,
  ])
    migration.up(port)
  const count = (table: string) =>
    Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n)
  return { db, port, count }
}

const TEXT = 'a piece of a request'
const DIGEST = 'd'.repeat(64)
const stored = {
  kind: 'participated',
  response: {},
  carried: JSON.stringify({ call: null, dispatches: [], parts: [], operation: null, held: 0 }),
}

const chunkFacts = (extra: Readonly<Record<string, JsonValue>> = {}) => ({
  intent: 'body-chunk',
  tenant: 't',
  call: 'c',
  digest: DIGEST,
  seq: 0,
  total: 2,
  chunk: chunkDigest(TEXT),
  body: TEXT,
  sweep: false,
  ...extra,
})

describe('a chunk the participant is handed', () => {
  it('is stored once by its digest and listed for each call that names it', () => {
    const { port, count } = database()
    expect(participant.execute(chunkFacts(), port)).toEqual(stored)
    expect(participant.execute(chunkFacts({ call: 'other' }), port)).toEqual(stored)
    expect([count('md_chunk'), count('md_request')]).toEqual([1, 2])
  })

  it.each([
    ['chunk', { chunk: chunkDigest('another text') }],
    ['seq', { seq: 2 }],
    ['seq', { seq: -1 }],
    ['total', { total: 0 }],
    ['body', { body: 7 }],
    ['tenant', { tenant: 7 }],
    ['call', { call: 7 }],
    ['digest', { digest: 7 }],
    ['chunk', { chunk: 7 }],
  ] as const)('is refused when its %s is wrong, and nothing is written', (reason, extra) => {
    const { port, count } = database()
    expect(participant.execute(chunkFacts(extra), port)).toEqual({
      kind: 'unsupported',
      basis: { reason },
    })
    expect([count('md_chunk'), count('md_request')]).toEqual([0, 0])
  })
})

describe('discarding the list of an admission that did not hold', () => {
  const discard = (extra: Readonly<Record<string, JsonValue>> = {}) => ({
    intent: 'body-discard',
    tenant: 't',
    call: 'c',
    digest: DIGEST,
    ...extra,
  })

  it('deletes the list of the call it names, and no other', () => {
    const { port, db } = database()
    participant.execute(chunkFacts(), port)
    participant.execute(chunkFacts({ call: 'other' }), port)
    expect(participant.execute(discard(), port)).toEqual(stored)
    expect(
      db
        .prepare('SELECT call FROM md_request')
        .all()
        .map(row => row['call']),
    ).toEqual(['other'])
  })

  it.each([
    ['tenant', { tenant: 7 }],
    ['call', { call: 7 }],
    ['digest', { digest: 7 }],
  ] as const)('is refused when its %s is wrong', (reason, extra) => {
    const { port, count } = database()
    participant.execute(chunkFacts(), port)
    expect(participant.execute(discard(extra), port)).toEqual({
      kind: 'unsupported',
      basis: { reason },
    })
    expect(count('md_request')).toBe(1)
  })
})

describe('the chunks a process remembers as stored', () => {
  const pieces = (chunks: readonly string[]) =>
    chunks.map((chunk, seq) => ({ seq, text: chunk, chunk }))
  const missing = (known: StoredChunks, tenant: string, chunks: readonly string[]) =>
    known.missing(tenant, pieces(chunks)).map(piece => piece.chunk)

  it('adds what each admission listed, per tenant, and forgets a tenant whole', () => {
    const known = new StoredChunks()
    expect(missing(known, 't', ['a'])).toEqual(['a'])
    known.keep('t', ['a'])
    known.keep('t', ['b'])
    expect(missing(known, 't', ['a', 'b', 'c'])).toEqual(['c'])
    expect(missing(known, 'u', ['a'])).toEqual(['a'])
    known.forget('t')
    expect(missing(known, 't', ['a'])).toEqual(['a'])
  })

  it('holds 4096 chunks at most: past that it starts over from the last list', () => {
    const known = new StoredChunks()
    const many = Array.from({ length: 4095 }, (_, at) => `k${String(at)}`)
    known.keep('t', many)
    known.keep('t', ['x'])
    expect(missing(known, 't', ['k0', 'x'])).toEqual([])
    known.keep('t', ['y'])
    expect(missing(known, 't', ['k0', 'x', 'y'])).toEqual(['k0', 'x'])
  })
})
