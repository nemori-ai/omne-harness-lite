import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MIGRATION } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE gd_reviews (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, line TEXT NOT NULL, last TEXT NOT NULL, at_ms INTEGER NOT NULL, done INTEGER NOT NULL, record TEXT NOT NULL)',
  'CREATE INDEX gd_reviews_line ON gd_reviews(line, last, at_ms) WHERE done = 1',
  'CREATE INDEX gd_reviews_at ON gd_reviews(at_ms) WHERE done = 1',
]

export default {
  ...MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    port.execute('SELECT * FROM gd_reviews LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
