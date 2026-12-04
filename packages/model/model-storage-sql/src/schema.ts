// The five tables of the durable Model call document and their migration. Each column is declared
// once, in `TABLES`: the DDL, the migration check and the row parser all read that list. Every
// table is keyed by tenant first, and every statement that reads or writes it filters on tenant.
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'

/** The participant name that a combination lists for the Model records. */
export const MODEL_PARTICIPANT = 'model'
/** The fact protocol of the participant and of both read handlers. */
export const PROTOCOL = '1'
export const MIGRATION = Object.freeze({ owner: 'model', id: '001-model-records' })

/**
 * `text` columns hold TEXT. `json` columns hold JSON text in the packed text form of sql-contract
 * §10.1, a BLOB. `int` columns hold INTEGER and travel as safe integers.
 */
export type ColumnKind = 'text' | 'json' | 'int'
export type Column = Readonly<{ name: string; kind: ColumnKind; nullable: boolean }>
export type Table = Readonly<{
  name: string
  columns: readonly Column[]
  primaryKey: readonly string[]
  /** Table constraints after the primary key: UNIQUE and CHECK clauses. */
  constraints: readonly string[]
  indexes: readonly string[]
}>

const SQL_TYPE: Readonly<Record<ColumnKind, string>> = {
  text: 'TEXT',
  json: 'BLOB',
  int: 'INTEGER',
}

const column = (name: string, kind: ColumnKind, nullable = false): Column => ({
  name,
  kind,
  nullable,
})

const CALL: Table = {
  name: 'md_call',
  columns: [
    column('tenant', 'text'),
    column('call', 'text'),
    column('row_version', 'int'),
    column('admission', 'text'),
    column('owner', 'json'),
    column('initiator', 'json'),
    column('request', 'json', true),
    column('request_digest', 'text'),
    column('state', 'json'),
    column('execution', 'json', true),
    column('retry', 'json', true),
    column('retry_position', 'json', true),
    column('retry_source', 'json', true),
    column('cursor', 'text'),
    column('snapshot', 'json', true),
    column('paging', 'json'),
    column('reads', 'json'),
    column('cleanup_failure', 'text', true),
    column('pending', 'int'),
  ],
  primaryKey: ['tenant', 'call'],
  constraints: ['CHECK (row_version >= 1)', 'CHECK (pending IN (0, 1))'],
  indexes: [
    'CREATE INDEX md_call_pending_idx ON md_call (tenant, call) WHERE pending = 1',
    'CREATE INDEX md_call_held_idx ON md_call (tenant) WHERE request IS NOT NULL',
  ],
}

/**
 * The body of the request of a call: the whole fixed request as JSON text, cut into chunks. The
 * call row keeps the head. A chunk is keyed by the call and the digest of the request, so the
 * chunks of another input of the same call are other rows. `total` is the chunk count of the body.
 */
const REQUEST: Table = {
  name: 'md_request',
  columns: [
    column('tenant', 'text'),
    column('call', 'text'),
    column('digest', 'text'),
    column('seq', 'int'),
    column('total', 'int'),
    column('body', 'json'),
  ],
  primaryKey: ['tenant', 'call', 'digest', 'seq'],
  constraints: ['CHECK (seq >= 0)', 'CHECK (total > seq)'],
  indexes: [],
}

const DISPATCH: Table = {
  name: 'md_dispatch',
  columns: [
    column('tenant', 'text'),
    column('call', 'text'),
    column('seq', 'int'),
    column('dispatch', 'text'),
    column('record', 'json'),
    column('logical_terminal', 'json', true),
    column('windows', 'json'),
    column('events', 'json'),
    column('next_seq', 'json'),
    column('trims', 'json'),
    column('had_content', 'json'),
    column('diagnostics', 'json'),
  ],
  primaryKey: ['tenant', 'call', 'seq'],
  constraints: ['UNIQUE (tenant, call, dispatch)', 'CHECK (seq >= 0)'],
  indexes: [],
}

const PART: Table = {
  name: 'md_part',
  columns: [
    column('tenant', 'text'),
    column('call', 'text'),
    column('seq', 'int'),
    column('block', 'int'),
    column('part', 'int'),
    column('kind', 'text'),
    column('payload', 'json'),
  ],
  primaryKey: ['tenant', 'call', 'seq', 'block', 'part'],
  constraints: ["CHECK (kind IN ('open', 'append', 'replace', 'seal'))", 'CHECK (part >= 0)'],
  indexes: [],
}

const OPERATION: Table = {
  name: 'md_operation',
  columns: [
    column('tenant', 'text'),
    column('operation', 'text'),
    column('call', 'text'),
    column('method', 'text'),
    column('fingerprint', 'text'),
    column('revision', 'text'),
    column('receipt', 'json'),
  ],
  primaryKey: ['tenant', 'operation'],
  constraints: [],
  indexes: ['CREATE INDEX md_operation_call_idx ON md_operation (tenant, call)'],
}

export const TABLES = Object.freeze({
  call: CALL,
  request: REQUEST,
  dispatch: DISPATCH,
  part: PART,
  operation: OPERATION,
})

export const MODEL_TABLES: readonly string[] = Object.values(TABLES).map(table => table.name)

function createTable(table: Table): string {
  const columns = table.columns.map(
    item => `${item.name} ${SQL_TYPE[item.kind]}${item.nullable ? '' : ' NOT NULL'}`,
  )
  const clauses = [...columns, `PRIMARY KEY (${table.primaryKey.join(', ')})`, ...table.constraints]
  return `CREATE TABLE ${table.name} (${clauses.join(', ')}) STRICT`
}

/** The DDL of migration `001-model-records`, in execution order. */
export const SCHEMA_STATEMENTS: readonly string[] = Object.values(TABLES).flatMap(table => [
  createTable(table),
  ...table.indexes,
])

function verify(port: MigrationPort): ReturnType<MigrationModule['verify']> {
  const found = port.execute(
    `SELECT name FROM sqlite_schema WHERE type = 'table' AND substr(name, 1, 3) = 'md_' LIMIT 100`,
    [],
  )
  const names = new Set(found.rows.map(row => String(row[0])))
  const missing = MODEL_TABLES.filter(name => !names.has(name))
  return missing.length === 0
    ? { kind: 'verified' }
    : { kind: 'failed', diagnostic: `missing tables: ${missing.join(',')}` }
}

/** The tenant's share split per execution slot: what each slot holds and what it promised back. */
const QUOTA: Table = {
  name: 'md_quota',
  columns: [
    column('tenant', 'text'),
    column('slot', 'text'),
    column('allocated', 'int'),
    column('promised', 'int'),
  ],
  primaryKey: ['tenant', 'slot'],
  constraints: ['CHECK (allocated >= 0)', 'CHECK (promised >= 0)'],
  indexes: [],
}

/** The numbered ask and give messages each side applied, so a repeated message changes nothing. */
const QUOTA_MESSAGE: Table = {
  name: 'md_quota_message',
  columns: [
    column('tenant', 'text'),
    column('slot', 'text'),
    column('kind', 'text'),
    column('message', 'text'),
  ],
  primaryKey: ['tenant', 'slot', 'kind', 'message'],
  constraints: ["CHECK (kind IN ('ask', 'give'))"],
  indexes: [],
}

export const QUOTA_TABLES: readonly string[] = [QUOTA.name, QUOTA_MESSAGE.name]

export const QUOTA_MIGRATION = Object.freeze({ owner: 'model', id: '002-model-quota' })

export const QUOTA_STATEMENTS: readonly string[] = [createTable(QUOTA), createTable(QUOTA_MESSAGE)]

/** The migration module of the Model tables. The provider runs it in its atomic migration. */
export const modelMigration: MigrationModule = {
  owner: MIGRATION.owner,
  id: MIGRATION.id,
  up(port) {
    for (const statement of SCHEMA_STATEMENTS) port.execute(statement, [])
  },
  verify,
}
export default modelMigration
