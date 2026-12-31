import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MIGRATION } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE lr_line (line TEXT NOT NULL PRIMARY KEY, version INTEGER NOT NULL, due REAL, due_at TEXT, head TEXT NOT NULL)',
  'CREATE INDEX lr_line_due ON lr_line(due, line)',
  'CREATE TABLE lr_ask (line TEXT NOT NULL, no INTEGER NOT NULL, standing TEXT NOT NULL, ask TEXT NOT NULL, PRIMARY KEY (line, no))',
  'CREATE TABLE lr_landing (line TEXT NOT NULL, kind TEXT NOT NULL, no INTEGER NOT NULL, open INTEGER NOT NULL, item TEXT NOT NULL, PRIMARY KEY (line, kind, no))',
  'CREATE INDEX lr_landing_open ON lr_landing(line, open)',
  'CREATE TABLE lr_op (line TEXT NOT NULL, op TEXT NOT NULL, version INTEGER NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (line, op))',
  'CREATE INDEX lr_op_version ON lr_op(line, version)',
]

export default {
  ...MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    for (const table of ['lr_line', 'lr_ask', 'lr_landing', 'lr_op'])
      port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
