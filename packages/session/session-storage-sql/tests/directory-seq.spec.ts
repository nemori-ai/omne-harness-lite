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

const cached = (port: Executor) =>
  port.execute(
    'SELECT created_at, last_activity_at, definition, seq FROM sl_directory_cache WHERE tenant = ? AND session = ?',
    ['tenant-a', 'session-1'],
  ).rows[0]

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

  it('keeps the times and the definition of the session when a later commit is no activity and names none', () => {
    const port = memory()
    const at = { tenant: 'tenant-a', session: 'session-1', entries: [] }
    planSessionDirectory(port, {
      ...at,
      seq: 1n,
      at: 'T1',
      previous: null,
      snapshot: { lifecycle: 'active', definition: { name: 'coding' } } as never,
    })
    const later = planSessionDirectory(port, {
      ...at,
      seq: 2n,
      at: 'T2',
      previous: { lifecycle: 'active' },
      snapshot: { lifecycle: 'active' },
    })
    expect(cached(port)).toEqual(['T1', 'T1', 'coding', 2])
    expect(later[0]).toMatchObject({
      kind: 'directory',
      row: { created_at: 'T1', last_activity_at: 'T1', definition: 'coding', seq: 2 },
    })
  })

  it('has no creation time and no definition for a session first seen after its start', () => {
    const port = memory()
    const seen = planSessionDirectory(port, {
      tenant: 'tenant-a',
      session: 'session-1',
      seq: 5n,
      at: 'T5',
      previous: { lifecycle: 'active' },
      snapshot: { lifecycle: 'active' },
      entries: [],
    })
    expect(cached(port)).toEqual([null, null, '', 5])
    expect(seen[0]).toMatchObject({
      row: { created_at: null, last_activity_at: null, definition: '' },
    })
  })
})
