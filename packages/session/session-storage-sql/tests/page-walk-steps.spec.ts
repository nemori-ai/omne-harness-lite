import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import {
  packText,
  type ReadHandlerModule,
  type SqlCell,
  type SqlValue,
} from '@omne-harness/sql-contract/worker'
import type { JsonValue } from '@omne-harness/sql-contract'
import { measureStatement } from '@omne-harness/sqlite-provider/testing'
import { describe, expect, it } from 'vitest'
import { EXECUTION_RECORD_SCHEMA, ITEM_SCHEMA } from '../src/worker/execution-record-schema.ts'
import openItems from '../src/worker/read-execution-open-items.ts'
import references from '../src/worker/read-references.ts'
import releasedScopes from '../src/worker/read-released-scopes.ts'
import { SCHEMA_STATEMENTS } from '../src/worker/schema.ts'

const ROWS = 3000

function longSession() {
  const db = new DatabaseSync(':memory:')
  for (const statement of [...SCHEMA_STATEMENTS, ...EXECUTION_RECORD_SCHEMA, ...ITEM_SCHEMA])
    db.exec(statement)
  db.exec(`BEGIN;
    INSERT INTO sl_journal VALUES ('t', 's', 1, 1, 'e');
    INSERT INTO er_execution (tenant, execution, session, revision, receipt, emitted_through)
      VALUES ('t', 'x', 's', 1, '{}', 0);`)
  const item = db.prepare(`INSERT INTO er_item VALUES ('t', 'x', ?, ?, ?, 1, ?)`)
  const scope = db.prepare(
    `INSERT INTO sl_released_scope_idx (tenant, session, scope, data) VALUES ('t', ?, ?, '{}')`,
  )
  const resident = db.prepare(
    `INSERT INTO sl_resident_idx (tenant, session, capability, resident_key, shape_digest) VALUES ('t', ?, ?, 'k', 'd')`,
  )
  db.exec(`INSERT INTO sl_resident_shape (tenant, digest, shape) VALUES ('t', 'd', '{}')`)
  for (let at = 0; at < ROWS; at += 1) {
    const key = String(at).padStart(5, '0')
    item.run(at % 3 === 0 ? 'loop' : 'op', key, at % 2, packText('{}'))
    scope.run(`s${key.slice(0, 3)}`, key)
    resident.run(`s${key.slice(0, 3)}`, key)
  }
  db.exec('COMMIT')
  return db
}

/** Walks a listing to its end through its handler: the keys it gave, and the steps SQLite took for each page. */
function walked(
  db: DatabaseSync,
  read: ReadHandlerModule,
  page: (after: JsonValue) => JsonValue,
  next: (output: never) => Readonly<{ keys: readonly string[]; after: JsonValue }>,
) {
  const keys: string[] = []
  const steps: number[] = []
  let after: JsonValue = null
  do {
    let taken = 0
    const port = {
      execute(sql: string, params: readonly SqlValue[]) {
        const asked = params as SQLInputValue[]
        taken += measureStatement(db, sql, asked).vmSteps
        const statement = db.prepare(sql)
        statement.setReadBigInts(true)
        return {
          columns: statement.columns().map(column => column.name),
          rows: statement.all(...asked).map(row => Object.values(row) as SqlCell[]),
          changes: 0n,
        }
      },
    }
    const answer = read.read(page(after), port as never)
    if (answer.kind !== 'read') throw new Error(answer.kind)
    const found = next(answer.output as never)
    keys.push(...found.keys)
    steps.push(taken)
    after = found.after
  } while (after !== null)
  return { keys, steps }
}

type Item = Readonly<{ family: string; item: string }>
type Items = Readonly<{ items: readonly Item[]; next: JsonValue }>
const itemsRead = (all: boolean) => (after: JsonValue) => ({
  tenant: 't',
  session: 's',
  execution: 'x',
  after,
  all,
})
const itemsNext = ({ items, next }: Items) => ({
  keys: items.map(each => `${each.family}/${each.item}`),
  after: next,
})

const LIMIT = 200
type Rows = Readonly<{ rows: readonly Readonly<Record<string, string>>[]; more: boolean }>
/** The key a listing of rows goes on after: the scope and the capability of the test's rows count up as they come. */
const rowsNext = (name: string) => {
  let given = 0
  return ({ rows, more }: Rows) => {
    given += rows.length
    const session = rows.at(-1)?.['session'] ?? ''
    const last = String(given - 1).padStart(5, '0')
    return {
      keys: rows.map(row => row['session'] ?? ''),
      after: more ? { session, [name]: last } : null,
    }
  }
}

describe('walking a long listing page by page', () => {
  it.each([
    ['every item of an execution', true, ROWS],
    ['its open items', false, ROWS / 2],
  ])(
    '%s: the last page takes no more steps than the first, and each key comes once, in order',
    (_name, all, rows) => {
      const { keys, steps } = walked(longSession(), openItems, itemsRead(all), itemsNext)
      expect(new Set(keys).size).toBe(rows)
      expect(keys).toEqual(keys.toSorted())
      expect(steps.length).toBeGreaterThan(5)
      expect(Math.max(...steps.slice(1))).toBeLessThanOrEqual(steps[0]! * 2)
    },
  )

  it.each([
    ['released scopes', releasedScopes, rowsNext('scope'), {}],
    ['resident references', references, rowsNext('capability'), { key: 'k' }],
  ])('%s: the last page takes no more steps than the first', (_name, read, next, asked) => {
    const page = (after: JsonValue) => ({ tenant: 't', limit: LIMIT, after, ...asked })
    const { keys, steps } = walked(longSession(), read, page, next as never)
    expect(keys).toHaveLength(ROWS)
    expect(keys).toEqual(keys.toSorted())
    expect(Math.max(...steps.slice(1))).toBeLessThanOrEqual(steps[0]! * 2)
  })

  it('no statement of a storage thread goes on after a key by OR, which an index cannot seek', () => {
    const directory = new URL('../src/worker/', import.meta.url)
    const found = readdirSync(directory).filter(name =>
      /[<>] \?\s+OR\s+\(/u.test(readFileSync(new URL(name, directory), 'utf8')),
    )
    // The archive list orders by a value it computes, downward, and by session upward: no index holds that order.
    expect(found).toEqual(['read-archived-sessions.ts'])
  })
})
