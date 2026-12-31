import type { LongRunTxn, Loaded, Owing } from '@omne-harness/long-run'
import { askSchema, headSchema, itemSchema } from '@omne-harness/long-run-contract'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { OPERATIONS_KEPT, ROW_LIMIT } from './schema.ts'

/** What both the participant and the read handler are given: one statement at a time, inside one transaction. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

const json = (value: SqlValue | undefined): unknown => JSON.parse(String(value))
/** A result that reaches past the limit fails instead of being cut. */
function all(port: SqlPort, sql: string, params: readonly SqlValue[]): QueryRows['rows'] {
  const { rows } = port.execute(`${sql} LIMIT ${String(ROW_LIMIT + 1)}`, params)
  if (rows.length > ROW_LIMIT) throw new Error('more rows than one statement may return')
  return rows
}

export function versionOf(port: SqlPort, line: string): number {
  const found = port.execute('SELECT version FROM lr_line WHERE line = ? LIMIT 1', [line]).rows[0]
  return found === undefined ? 0 : Number(found[0])
}

export function answeredBy(port: SqlPort, line: string, operation: string) {
  const sql = 'SELECT answer FROM lr_op WHERE line = ? AND op = ? LIMIT 1'
  const found = port.execute(sql, [line, operation]).rows[0]
  return found === undefined ? null : (json(found[0]) as Record<string, unknown>)
}

export const sqlTxn = (port: SqlPort): LongRunTxn => ({
  version: line => versionOf(port, line),
  answered: (line, operation) => answeredBy(port, line, operation),
  put({ line, head, due, asks, items, operation }) {
    port.execute('DELETE FROM lr_line WHERE line = ?', [line])
    port.execute('INSERT INTO lr_line (line, version, due, due_at, head) VALUES (?, ?, ?, ?, ?)', [
      line,
      head.version,
      due === null ? null : Date.parse(due),
      due,
      JSON.stringify(head),
    ])
    for (const ask of asks) {
      port.execute('DELETE FROM lr_ask WHERE line = ? AND no = ?', [line, ask.no])
      port.execute('INSERT INTO lr_ask (line, no, standing, ask) VALUES (?, ?, ?, ?)', [
        line,
        ask.no,
        ask.standing.kind,
        JSON.stringify(ask),
      ])
    }
    for (const item of items) {
      const at = [line, item.kind, item.no]
      port.execute('DELETE FROM lr_landing WHERE line = ? AND kind = ? AND no = ?', at)
      port.execute('INSERT INTO lr_landing (line, kind, no, open, item) VALUES (?, ?, ?, ?, ?)', [
        ...at,
        item.became === null ? 1 : 0,
        JSON.stringify(item),
      ])
    }
    if (operation === null) return
    port.execute('INSERT INTO lr_op (line, op, version, answer) VALUES (?, ?, ?, ?)', [
      line,
      operation.id,
      head.version,
      JSON.stringify(operation.answer),
    ])
    const oldest = head.version - OPERATIONS_KEPT
    port.execute('DELETE FROM lr_op WHERE line = ? AND version <= ?', [line, oldest])
  },
})

/** Every stored row is parsed where it is read: a row that does not fit its schema fails the read. */
export function loaded(port: SqlPort, line: string, operation: string | null): Loaded {
  const head = port.execute('SELECT head FROM lr_line WHERE line = ? LIMIT 1', [line]).rows[0]
  if (head === undefined) return { book: null, answer: null }
  const asks = "SELECT ask FROM lr_ask WHERE line = ? AND standing <> 'dropped' ORDER BY no"
  const items = 'SELECT item FROM lr_landing WHERE line = ? AND open = 1 ORDER BY rowid'
  return {
    book: {
      head: headSchema.parse(json(head[0])),
      asks: all(port, asks, [line]).map(([ask]) => askSchema.parse(json(ask))),
      items: all(port, items, [line]).map(([item]) => itemSchema.parse(json(item))),
    },
    answer: operation === null ? null : answeredBy(port, line, operation),
  }
}

export function wordsBetween(port: SqlPort, line: string, from: number, to: number) {
  const words =
    "SELECT item FROM lr_landing WHERE line = ? AND kind = 'word' AND no BETWEEN ? AND ? ORDER BY no"
  return all(port, words, [line, from, to]).map(([item]) => itemSchema.parse(json(item)))
}

export const linesOf = (port: SqlPort): readonly string[] =>
  all(port, 'SELECT line FROM lr_line ORDER BY line', []).map(([line]) => String(line))

export function owingAt(port: SqlPort, now: string): Owing {
  const at = Date.parse(now)
  const lines = all(port, 'SELECT line FROM lr_line WHERE due <= ? ORDER BY line', [at])
  const later = 'SELECT due_at FROM lr_line WHERE due > ? ORDER BY due LIMIT 1'
  const next = port.execute(later, [at]).rows[0]?.[0]
  return {
    lines: lines.map(([line]) => String(line)),
    next: typeof next === 'string' ? next : null,
  }
}
