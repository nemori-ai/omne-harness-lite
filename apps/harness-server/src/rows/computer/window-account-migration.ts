import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import {
  LOCK_TABLE,
  TERM_TABLE,
  WAY_TABLE,
  WINDOW_ACCOUNT_MIGRATION,
  WINDOW_TABLE,
} from './window-account-material.ts'

export default {
  ...WINDOW_ACCOUNT_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${TERM_TABLE} (one INTEGER PRIMARY KEY CHECK (one = 1), term INTEGER NOT NULL) STRICT`,
      [],
    )
    port.execute(`INSERT INTO ${TERM_TABLE} (one, term) VALUES (1, 0)`, [])
    port.execute(
      `CREATE TABLE ${WINDOW_TABLE} (window TEXT PRIMARY KEY, owner TEXT NOT NULL) STRICT`,
      [],
    )
    port.execute(
      `CREATE TABLE ${LOCK_TABLE} (lock TEXT PRIMARY KEY, owed TEXT NOT NULL) STRICT`,
      [],
    )
    port.execute(
      `CREATE TABLE ${WAY_TABLE} (way TEXT PRIMARY KEY, touched TEXT NOT NULL) STRICT`,
      [],
    )
  },
  verify(port) {
    const count = port.execute(
      `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('${TERM_TABLE}', '${WINDOW_TABLE}', '${LOCK_TABLE}', '${WAY_TABLE}') LIMIT 1`,
      [],
    ).rows[0]?.[0]
    return count === 4n
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'computer_windows_tables_missing' }
  },
} satisfies MigrationModule
