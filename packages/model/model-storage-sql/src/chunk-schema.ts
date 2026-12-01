import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import type { Table } from './schema.ts'

export const CHUNK_MIGRATION = Object.freeze({ owner: 'model', id: '004-request-chunks' })

export const REQUEST_MANIFEST: Table = {
  name: 'md_request',
  columns: [
    { name: 'tenant', kind: 'text', nullable: false },
    { name: 'call', kind: 'text', nullable: false },
    { name: 'digest', kind: 'text', nullable: false },
    { name: 'seq', kind: 'int', nullable: false },
    { name: 'total', kind: 'int', nullable: false },
    { name: 'chunk', kind: 'text', nullable: false },
  ],
  primaryKey: ['tenant', 'call', 'digest', 'seq'],
  constraints: ['CHECK (seq >= 0)', 'CHECK (total > seq)'],
  indexes: ['CREATE INDEX md_request_chunk_idx ON md_request (tenant, chunk)'],
}

export const REQUEST_CHUNK: Table = {
  name: 'md_chunk',
  columns: [
    { name: 'tenant', kind: 'text', nullable: false },
    { name: 'chunk', kind: 'text', nullable: false },
    { name: 'body', kind: 'json', nullable: false },
    { name: 'since', kind: 'int', nullable: true },
  ],
  primaryKey: ['tenant', 'chunk'],
  constraints: [],
  indexes: [],
}

const STATEMENTS: readonly string[] = [
  'DROP TABLE md_request',
  'CREATE TABLE md_request (tenant TEXT NOT NULL, call TEXT NOT NULL, digest TEXT NOT NULL, seq INTEGER NOT NULL, total INTEGER NOT NULL, chunk TEXT NOT NULL, PRIMARY KEY (tenant, call, digest, seq), CHECK (seq >= 0), CHECK (total > seq)) STRICT',
  ...REQUEST_MANIFEST.indexes,
  'CREATE TABLE md_chunk (tenant TEXT NOT NULL, chunk TEXT NOT NULL, body BLOB NOT NULL, since INTEGER, PRIMARY KEY (tenant, chunk)) STRICT',
]

function verify(port: MigrationPort): ReturnType<MigrationModule['verify']> {
  const found = port.execute(
    `SELECT name FROM sqlite_schema WHERE (type = 'table' AND name = 'md_chunk') OR (type = 'index' AND name = 'md_request_chunk_idx') LIMIT 2`,
    [],
  )
  return found.rows.length === 2
    ? { kind: 'verified' }
    : { kind: 'failed', diagnostic: 'missing: md_chunk or md_request_chunk_idx' }
}

export const requestChunkMigration: MigrationModule = {
  owner: CHUNK_MIGRATION.owner,
  id: CHUNK_MIGRATION.id,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify,
}
export default requestChunkMigration
