// The continuation records keyed by the call as well (mcp-4): a mark made without it is not carried over.
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import type { MigrationPort } from '@omne-harness/sql-contract/worker'
import first from '../src/migration.ts'
import { mcpSqlMaterials } from '../src/materials.ts'
import continuations from '../src/migration-continuations.ts'
import { markOnce } from '../src/rows.ts'

function portOf(db: DatabaseSync): MigrationPort {
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      const select = /^\s*SELECT/iu.test(sql)
      if (select) {
        const rows = statement.all(...(params as never[])).map(row => Object.values(row))
        return {
          columns: statement.columns().map(column => column.name),
          rows,
          changes: 0n,
          lastInsertRowid: null,
        } as never
      }
      const run = statement.run(...(params as never[]))
      return { columns: [], rows: [], changes: BigInt(run.changes), lastInsertRowid: null } as never
    },
  }
}

it('mcp-4 drops the marks made without the call, and keys each mark by tenant, call and checkpoint', () => {
  const db = new DatabaseSync(':memory:')
  const port = portOf(db)
  first.up(port)
  port.execute('INSERT INTO mcp_continuations (tenant, checkpoint) VALUES (?, ?)', [
    't1',
    'sha256:a',
  ])
  continuations.up(port)
  expect(continuations.verify(port)).toEqual({ kind: 'verified' })
  expect(port.execute('SELECT * FROM mcp_continuations', []).rows).toEqual([])
  expect(markOnce(port as never, 't1', 'call-1', 'sha256:a')).toBe('marked')
  expect(markOnce(port as never, 't1', 'call-2', 'sha256:a')).toBe('marked')
  expect(markOnce(port as never, 't1', 'call-1', 'sha256:a')).toBe('already')
  expect(markOnce(port as never, 't2', 'call-1', 'sha256:a')).toBe('marked')
  expect(() =>
    port.execute(
      'INSERT INTO mcp_continuations (tenant, invocation, checkpoint) VALUES (?, ?, ?)',
      ['t1', 'call-1', 'sha256:a'],
    ),
  ).toThrow(/UNIQUE/u)
})

it('mcp-4 is stored as mcp.store/mcp-4 after mcp-3, from its own module, and the reader waits for it', () => {
  const step = (id: string) => ({ owner: 'mcp.store', id })
  const { migrations, readHandlers } = mcpSqlMaterials()
  expect({ owner: continuations.owner, id: continuations.id }).toEqual(step('mcp-4'))
  expect(migrations.map(({ owner, id, requires }) => ({ owner, id, requires }))).toEqual([
    { ...step('mcp-1'), requires: [] },
    { ...step('mcp-2'), requires: [step('mcp-1')] },
    { ...step('mcp-3'), requires: [step('mcp-2')] },
    { ...step('mcp-4'), requires: [step('mcp-3')] },
  ])
  expect(migrations[3]?.moduleUrl).toMatch(/\/migration-continuations\.ts$/u)
  expect(readHandlers[0]?.requiresMigrations).toEqual(
    ['mcp-1', 'mcp-2', 'mcp-3', 'mcp-4'].map(step),
  )
})
