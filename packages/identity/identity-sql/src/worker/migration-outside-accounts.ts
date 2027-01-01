import type { MigrationModule } from '@omne-harness/sql-contract/worker'

const migration: MigrationModule = {
  owner: 'identity',
  id: '005-outside-accounts',
  up(port) {
    port.execute(
      `CREATE TABLE id_bound_account (
      platform TEXT NOT NULL, outside TEXT NOT NULL, tenant_text TEXT NOT NULL, account TEXT NOT NULL,
      credential_revision INTEGER NOT NULL, bound_at TEXT NOT NULL,
      PRIMARY KEY (platform, outside), UNIQUE (tenant_text, platform)) STRICT`,
      [],
    )
    port.execute(
      `CREATE TABLE id_binding_code (
      tenant_text TEXT NOT NULL PRIMARY KEY, platform TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
      login TEXT NOT NULL, credential_revision INTEGER NOT NULL, expires_at TEXT NOT NULL) STRICT`,
      [],
    )
    port.execute(
      `CREATE TABLE id_binding_try (
      platform TEXT NOT NULL, outside TEXT NOT NULL, wrong INTEGER NOT NULL, rest_until TEXT,
      tried_at TEXT NOT NULL, PRIMARY KEY (platform, outside)) STRICT`,
      [],
    )
  },
  verify(port) {
    for (const table of ['id_bound_account', 'id_binding_code', 'id_binding_try'])
      port.execute(`SELECT 1 FROM ${table} LIMIT 1`, [])
    return { kind: 'verified' }
  },
}
export default migration
