import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'

export type TableRebuild = Readonly<{
  table: string
  /** The statements that make the table and its indexes again. */
  ddl: readonly string[]
  /** The tables whose foreign keys point at it, each after the ones it points at. */
  dependents: readonly string[]
  /** The table numbers its rows itself, and a number once given is not given again. */
  counted: boolean
}>

type Kept = Readonly<{ table: string; rows: ReturnType<MigrationPort['execute']> }>

function refill(port: MigrationPort, { table, rows }: Kept): void {
  const places = rows.columns.map(() => '?').join(',')
  for (const row of rows.rows)
    port.execute(`INSERT INTO ${table}(${rows.columns.join(',')}) VALUES (${places})`, row)
}

/** Makes a table again with other constraints and puts every row back; a column the old table lacked stays empty. */
export function rebuildTable(port: MigrationPort, rebuild: TableRebuild): void {
  const { table, dependents } = rebuild
  const kept = [table, ...dependents].map((name): Kept => ({
    table: name,
    rows: port.execute(`SELECT * FROM ${name}`, []),
  }))
  const counter = rebuild.counted
    ? port.execute('SELECT seq FROM sqlite_sequence WHERE name=?', [table]).rows[0]?.[0]
    : undefined
  for (const name of dependents.toReversed()) port.execute(`DELETE FROM ${name}`, [])
  port.execute(`DROP TABLE ${table}`, [])
  for (const statement of rebuild.ddl) port.execute(statement, [])
  for (const each of kept) refill(port, each)
  if (counter === undefined || counter === null) return
  port.execute('DELETE FROM sqlite_sequence WHERE name=?', [table])
  port.execute('INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)', [table, counter])
}

/** A migration that rebuilds one table so that it has one more column. */
export function addColumnByRebuild(
  rebuild: TableRebuild,
  column: string,
): Pick<MigrationModule, 'up' | 'verify'> {
  return {
    up(port) {
      rebuildTable(port, rebuild)
    },
    verify(port) {
      const declared = port.execute(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=? AND instr(sql,?)>0 LIMIT 1",
        [rebuild.table, `${column} TEXT`],
      )
      return declared.rows.length
        ? { kind: 'verified' }
        : { kind: 'failed', diagnostic: `column_missing: ${rebuild.table}.${column}` }
    },
  }
}
