import {
  constants as C,
  type DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from 'node:sqlite'
import type { QueryRows, SqlCell, SqlValue } from '@omne-harness/sql-contract/worker'
import { DataError, isDataError } from './errors.ts'
import { boundBytes, type StatementTally } from './statements.ts'

export const BASE_FUNCTIONS: ReadonlySet<string> = new Set([
  'abs',
  'avg',
  'coalesce',
  'count',
  'glob',
  'group_concat',
  'hex',
  'ifnull',
  'iif',
  'instr',
  'length',
  'like',
  'lower',
  'ltrim',
  'max',
  'min',
  'nullif',
  'printf',
  'format',
  'quote',
  'replace',
  'round',
  'rtrim',
  'substr',
  'substring',
  'sum',
  'total',
  'trim',
  'typeof',
  'unicode',
  'upper',
  'zeroblob',
  'json_extract',
  'json_valid',
  'json_type',
  'json_array_length',
])

export type Decision = (action: number, arg1: string | null, arg2: string | null) => boolean

const INTERNAL_TABLES = new Set(['sqlite_master', 'sqlite_schema', 'sqlite_sequence'])
const QUICK_CHECK = 'pragma_quick_check'

function functionSet(extra: readonly string[]): Set<string> {
  return new Set([...BASE_FUNCTIONS, ...extra.map(name => name.toLowerCase())])
}

export function participantDecision(
  ownedTables: readonly string[],
  readTables: readonly string[],
  allowedFunctions: readonly string[],
): Decision {
  const write = new Set(ownedTables)
  const read = new Set([...ownedTables, ...readTables])
  const functions = functionSet(allowedFunctions)
  return (action, arg1, arg2) => {
    switch (action) {
      case C.SQLITE_SELECT:
      case C.SQLITE_RECURSIVE:
        return true
      case C.SQLITE_READ:
        return arg1 !== null && read.has(arg1)
      case C.SQLITE_INSERT:
      case C.SQLITE_UPDATE:
      case C.SQLITE_DELETE:
        return arg1 !== null && write.has(arg1)
      case C.SQLITE_FUNCTION:
        return arg2 !== null && functions.has(arg2.toLowerCase())
      default:
        return false
    }
  }
}

export function functionsStatementsCanCall(db: DatabaseSync): ReadonlySet<string> {
  const rows = db.prepare('select distinct name from pragma_function_list').all()
  return new Set(rows.map(row => String(row['name']).toLowerCase()))
}

const RENAMES_OR_DROPS = /^sqlite_(rename|drop)_/u

export function migrationDecision(
  ownedTables: readonly string[],
  requiredTables: readonly string[],
  callable: ReadonlySet<string>,
): Decision {
  const write = new Set(ownedTables)
  const read = new Set([...ownedTables, ...requiredTables])
  const functions = functionSet([])
  const calledBySqliteToAdd = (name: string) =>
    name.startsWith('sqlite_') && !callable.has(name) && !RENAMES_OR_DROPS.test(name)
  const createdIndexes = new Set<string>()
  return (action, arg1, arg2) => {
    switch (action) {
      case C.SQLITE_SELECT:
      case C.SQLITE_RECURSIVE:
        return true
      case C.SQLITE_READ:
        return (
          arg1 !== null && (read.has(arg1) || INTERNAL_TABLES.has(arg1) || arg1 === QUICK_CHECK)
        )
      case C.SQLITE_CREATE_TABLE:
      case C.SQLITE_DROP_TABLE:
      case C.SQLITE_INSERT:
      case C.SQLITE_UPDATE:
      case C.SQLITE_DELETE:
        return arg1 !== null && (write.has(arg1) || INTERNAL_TABLES.has(arg1))
      case C.SQLITE_CREATE_INDEX: {
        const allowed = arg2 !== null && write.has(arg2)
        if (allowed && arg1 !== null) createdIndexes.add(arg1)
        return allowed
      }
      case C.SQLITE_DROP_INDEX:
      case C.SQLITE_CREATE_TRIGGER:
      case C.SQLITE_DROP_TRIGGER:
      case C.SQLITE_ALTER_TABLE:
        return arg2 !== null && write.has(arg2)
      // CREATE INDEX also raises SQLITE_REINDEX with the index name. Allow only names CREATE_INDEX
      // allowed, so a REINDEX of another owner's index or table stays denied.
      case C.SQLITE_REINDEX:
        return arg1 !== null && createdIndexes.has(arg1)
      case C.SQLITE_FUNCTION: {
        const name = arg2?.toLowerCase()
        return name !== undefined && (functions.has(name) || calledBySqliteToAdd(name))
      }
      // ADD COLUMN on a STRICT or checked table runs `pragma_quick_check(<table>)`: only for an owned table.
      case C.SQLITE_PRAGMA:
        return arg1 === 'quick_check' && arg2 !== null && write.has(arg2)
      default:
        return false
    }
  }
}

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n

function bind(value: SqlValue): null | number | bigint | string | Uint8Array {
  if (value === null || typeof value === 'string' || value instanceof Uint8Array) return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DataError('parameter is not finite')
    return value
  }
  if (typeof value === 'bigint') {
    if (value < INT64_MIN || value > INT64_MAX) throw new DataError('bigint out of range')
    return value
  }
  throw new DataError('parameter type is not a SQL value')
}

export class RowLimitError extends Error {}

const WRITES: ReadonlySet<number> = new Set([C.SQLITE_INSERT, C.SQLITE_UPDATE, C.SQLITE_DELETE])

/** `policy` names what the decision allows, by content: statements it compiled are kept for it (SPEC 参加者端口). */
export type GatewayOptions = Readonly<{
  maxRows?: number
  policy?: string
  counted?: Readonly<{ tally: StatementTally; owner: string }>
}>

export const readPolicy = (readTables: readonly string[]): string =>
  JSON.stringify(['read', [...readTables].sort()])

export const participantPolicy = (
  ownedTables: readonly string[],
  readTables: readonly string[],
  allowedFunctions: readonly string[],
): string =>
  JSON.stringify([
    'participant',
    [...ownedTables].sort(),
    [...readTables].sort(),
    allowedFunctions.map(name => name.toLowerCase()).sort(),
  ])

type Compiled = Readonly<{ statement: StatementSync; inserts: boolean; writes: readonly string[] }>

const KEPT_STATEMENTS = 512

type Kept = {
  schema: unknown
  byPolicy: Map<string, Map<string, Compiled>>
  asked: SqlGateway | null
  passing: boolean
}

const keptOn = new WeakMap<DatabaseSync, Kept>()

export function compiledOnce(db: DatabaseSync, sql: string): StatementSync {
  const own = statementsOf(db, '')
  let compiled = own.get(sql)
  if (compiled === undefined) {
    compiled = { statement: db.prepare(sql), inserts: false, writes: [] }
    own.set(sql, compiled)
  }
  return compiled.statement
}

function keptOf(db: DatabaseSync): Kept {
  let kept = keptOn.get(db)
  if (kept === undefined)
    keptOn.set(db, (kept = { schema: undefined, byPolicy: new Map(), asked: null, passing: false }))
  return kept
}

function statementsOf(db: DatabaseSync, policy: string): Map<string, Compiled> {
  const { byPolicy } = keptOf(db)
  let statements = byPolicy.get(policy)
  if (statements === undefined) byPolicy.set(policy, (statements = new Map()))
  return statements
}

function sameSchemaOrForget(db: DatabaseSync): void {
  const kept = keptOf(db)
  const row = compiledOnce(db, 'pragma schema_version').get() as { schema_version?: unknown }
  if (kept.schema === row.schema_version) return
  for (const policy of kept.byPolicy.keys()) if (policy !== '') kept.byPolicy.delete(policy)
  kept.schema = row.schema_version
}

export class SqlGateway {
  violated = false
  rowLimitHit = false
  dataFailure = false
  environmentFailure: unknown = null

  /** The tables the statements this gateway ran may have written. */
  readonly written = new Set<string>()

  private open = true
  private sawInsert = false
  private sawWrites: string[] = []
  private rowsRead = 0
  private readonly db: DatabaseSync
  private readonly maxRows: number
  private readonly statements: Map<string, Compiled> | null
  private readonly decide: Decision
  private readonly counted: NonNullable<GatewayOptions['counted']> | null

  constructor(db: DatabaseSync, decide: Decision, options: GatewayOptions = {}) {
    this.db = db
    this.counted = options.counted ?? null
    this.maxRows = options.maxRows ?? Number.POSITIVE_INFINITY
    if (options.policy === undefined) this.statements = null
    else {
      sameSchemaOrForget(db)
      this.statements = statementsOf(db, options.policy)
    }
    this.decide = decide
    asking(db, this)
  }

  judge(action: number, arg1: string | null, arg2: string | null): number {
    if (action === C.SQLITE_INSERT && arg1 !== null && !arg1.startsWith('sqlite_'))
      this.sawInsert = true
    if (WRITES.has(action) && arg1 !== null) this.sawWrites.push(arg1)
    if (this.decide(action, arg1, arg2)) return C.SQLITE_OK
    this.violated = true
    return C.SQLITE_DENY
  }

  get isOpen(): boolean {
    return this.open
  }

  guard(): void {
    if (this.open) return
    this.violated = true
    throw new Error('port is closed')
  }

  execute(sql: string, params: readonly SqlValue[]): QueryRows {
    this.guard()
    try {
      const bound = params.map(bind)
      const statement = this.compiled(sql)
      for (const table of this.sawWrites) this.written.add(table)
      const { counted } = this
      if (counted === null) return this.answer(statement, bound)
      return counted.tally.measure(
        this.db,
        counted.owner,
        sql,
        statement,
        () => this.answer(statement, bound),
        answered => ({
          rows: answered.rows.length,
          changes: Number(answered.changes),
          bound: boundBytes(bound),
        }),
      )
    } catch (error) {
      this.open = false
      if (error instanceof RowLimitError) throw error
      if (!this.violated) {
        if (isDataError(error)) this.dataFailure = true
        else this.environmentFailure = error
      }
      throw error
    }
  }

  private answer(statement: StatementSync, bound: readonly ReturnType<typeof bind>[]): QueryRows {
    const columns = statement.columns().map(column => column.name)
    if (columns.length > 0)
      return { columns, rows: this.collect(statement, bound), changes: 0n, lastInsertRowid: null }
    const result = statement.run(...bound)
    return {
      columns: [],
      rows: [],
      changes: BigInt(result.changes),
      lastInsertRowid: this.sawInsert ? BigInt(result.lastInsertRowid) : null,
    }
  }

  private compiled(sql: string): StatementSync {
    const kept = this.statements?.get(sql)
    if (kept !== undefined) {
      this.sawInsert = kept.inserts
      this.sawWrites = [...kept.writes]
      return kept.statement
    }
    this.sawInsert = false
    this.sawWrites = []
    const statement = this.db.prepare(sql)
    statement.setReadBigInts(true)
    statement.setReturnArrays(true)
    if (this.statements !== null) {
      if (this.statements.size >= KEPT_STATEMENTS)
        this.statements.delete(this.statements.keys().next().value as string)
      this.statements.set(sql, { statement, inserts: this.sawInsert, writes: this.sawWrites })
    }
    return statement
  }

  private collect(statement: StatementSync, bound: readonly unknown[]): SqlCell[][] {
    const rows: SqlCell[][] = []
    for (const row of statement.iterate(...(bound as SQLInputValue[])) as Iterable<unknown[]>) {
      this.rowsRead += 1
      if (this.rowsRead > this.maxRows) {
        this.rowLimitHit = true
        throw new RowLimitError('row ceiling')
      }
      const cells = Array.from({ length: row.length }, () => undefined as unknown as SqlCell)
      for (let index = 0; index < row.length; index += 1) {
        const value: unknown = row[index]
        if (value === null || typeof value === 'bigint' || typeof value === 'string')
          cells[index] = value
        else if (typeof value === 'number') cells[index] = value
        else if (value instanceof Uint8Array) cells[index] = new Uint8Array(value)
        else throw new DataError('unsupported SQLite value')
      }
      rows.push(cells)
    }
    return rows
  }

  close(): void {
    this.open = false
    asking(this.db, null, this)
  }
}

// Set once per connection: setting an authorizer again makes SQLite compile every kept statement anew.
function asking(db: DatabaseSync, gateway: SqlGateway | null, leaving?: SqlGateway): void {
  const kept = keptOf(db)
  if (gateway === null && kept.asked !== leaving) return
  kept.asked = gateway
  if (kept.passing) return
  kept.passing = true
  db.setAuthorizer((action, arg1, arg2) =>
    kept.asked === null ? C.SQLITE_OK : kept.asked.judge(action, arg1, arg2),
  )
}
