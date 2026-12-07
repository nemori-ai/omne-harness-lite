import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { StatementTally, type StatementDelta } from './worker/statements.ts'

export type MeasuredStatement = Omit<StatementDelta, 'owner' | 'sql'>

/** One run of a statement the way a provider counting statements counts it: steps, rows and the plan. */
export function measureStatement(
  db: DatabaseSync,
  sql: string,
  params: readonly SQLInputValue[] = [],
): MeasuredStatement {
  const tally = new StatementTally()
  const statement = db.prepare(sql)
  tally.measure(
    db,
    'measured',
    sql,
    statement,
    () => statement.all(...params),
    rows => ({ rows: rows.length, changes: 0, bound: 0 }),
  )
  const [counted] = tally.drain()
  if (counted === undefined) throw new Error('a measured statement left no count')
  const { owner: _owner, sql: _sql, ...rest } = counted
  return rest
}
