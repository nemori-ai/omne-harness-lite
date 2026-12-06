import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  DIRECTORY_CACHE_STATEMENTS,
  DIRECTORY_SEQ_STATEMENTS,
  SESSION_LIST_STATEMENTS,
} from '../src/worker/schema.ts'
import { planSessionDirectory } from '../src/worker/session-list.ts'
import type { Executor, Row } from '../src/worker/support.ts'

type SqlCell = Row[string]

function memory(): Executor {
  const db = new DatabaseSync(':memory:')
  for (const statement of [
    ...SESSION_LIST_STATEMENTS,
    ...DIRECTORY_CACHE_STATEMENTS,
    ...DIRECTORY_SEQ_STATEMENTS,
  ])
    db.exec(statement)
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      const values = params as SQLInputValue[]
      if (/^\s*(select|pragma)/i.test(sql)) {
        const objects = statement.all(...values) as Record<string, SqlCell>[]
        const first = objects[0]
        const columns = first === undefined ? [] : Object.keys(first)
        return {
          columns,
          rows: objects.map(object => columns.map(name => object[name] ?? null)),
          changes: 0n,
        }
      }
      const info = statement.run(...values)
      return { columns: [], rows: [], changes: BigInt(info.changes) }
    },
  }
}

function projected(port: Executor, seq: number, at: string) {
  return planSessionDirectory(port, {
    tenant: 'tenant-a',
    session: 'session-1',
    seq: BigInt(seq),
    at,
    previous: null,
    snapshot: { lifecycle: 'active' },
    entries: [],
  })
}

describe('the tenant directory projection', () => {
  it('keeps what a newer seq wrote when an older seq arrives after it', () => {
    const port = memory()
    const first = projected(port, 2, 'T2')
    expect(first.length).toBeGreaterThan(0)
    const late = projected(port, 1, 'T1')
    expect(late).toEqual([])
    const row = port.execute(
      'SELECT last_activity_at, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
      ['tenant-a', 'session-1'],
    ).rows[0]
    expect(row?.[0]).toBe('T2')
    expect(row?.[1]).toBe(2)
  })

  it('writes a row for the first commit and for each later seq in order', () => {
    const port = memory()
    projected(port, 1, 'T1')
    expect(projected(port, 2, 'T2').length).toBeGreaterThan(0)
    const row = port.execute(
      'SELECT last_activity_at, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
      ['tenant-a', 'session-1'],
    ).rows[0]
    expect(row?.[0]).toBe('T2')
    expect(row?.[1]).toBe(2)
  })
})
