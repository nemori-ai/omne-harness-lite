import type { Kept, Reviews } from '@omne-harness/guardian'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import { z } from 'zod'
import { keptSchema, reviewSchema } from './record.ts'
import { ROW_LIMIT } from './schema.ts'

/** What the participant and the read handler are both given: one statement at a time, inside one transaction. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

const parsed = ({ rows }: QueryRows): Kept[] =>
  rows.map(row => keptSchema.parse(JSON.parse(String(row[0]))))
const DONE = 'SELECT record FROM gd_reviews WHERE done = 1'
const LATEST_FIRST = 'ORDER BY at_ms DESC, seq DESC LIMIT ?'
const atMost = (most: number) => Math.min(most, ROW_LIMIT)

export const read = (port: SqlPort, id: string): Kept | null =>
  parsed(port.execute('SELECT record FROM gd_reviews WHERE id = ? LIMIT 1', [id]))[0] ?? null
export const lately = (port: SqlPort, line: string, last: string, most: number): Kept[] =>
  parsed(
    port.execute(`${DONE} AND line = ? AND last = ? ${LATEST_FIRST}`, [line, last, atMost(most)]),
  )
export const latest = (port: SqlPort, most: number): Kept[] =>
  parsed(port.execute(`${DONE} ${LATEST_FIRST}`, [atMost(most)]))

export const keepCommandSchema = z.strictObject({
  before: reviewSchema.nullable(),
  next: keptSchema,
}) satisfies z.ZodType<
  Readonly<{ before: Parameters<Reviews['keep']>[1]; next: Parameters<Reviews['keep']>[2] }>
>

/** Written only where it follows what is there now, compared and written in one transaction. */
export function keep(port: SqlPort, command: unknown): boolean {
  const { before, next } = keepCommandSchema.parse(command)
  const now = read(port, next.id)?.review ?? null
  if (JSON.stringify(now) !== JSON.stringify(before)) return false
  const columns = [
    next.line,
    next.last,
    next.atMs,
    next.review.state === 'concluded' ? 1 : 0,
    JSON.stringify(next),
    next.id,
  ]
  port.execute(
    now === null
      ? 'INSERT INTO gd_reviews (line, last, at_ms, done, record, id) VALUES (?, ?, ?, ?, ?, ?)'
      : 'UPDATE gd_reviews SET line = ?, last = ?, at_ms = ?, done = ?, record = ? WHERE id = ?',
    columns,
  )
  return true
}
