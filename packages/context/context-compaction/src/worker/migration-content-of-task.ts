import type { MigrationModule } from '@omne-harness/sql-contract/worker'

/** Content was kept for a tenant and never let go. It belongs to one task now, and only what the record of the task names comes along. */
const migration: MigrationModule = {
  owner: 'context.compaction.tasks',
  id: '003-content-of-task',
  up(port) {
    port.execute(
      `CREATE TABLE cc_task_content (
      task_key TEXT NOT NULL, digest TEXT NOT NULL, part INTEGER NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(task_key, digest, part)
    )`,
      [],
    )
    for (const [key, tenant, record] of port.execute(
      'SELECT task_key, tenant, record FROM cc_task',
      [],
    ).rows) {
      const manifest = JSON.parse(String(record)) as readonly Readonly<{ digest: string }>[]
      for (const digest of new Set(manifest.map(content => content.digest)))
        port.execute(
          `INSERT INTO cc_task_content(task_key, digest, part, payload)
          SELECT ?, digest, part, payload FROM cc_content WHERE tenant = ? AND digest = ?`,
          [key ?? null, tenant ?? null, digest],
        )
    }
    port.execute('DROP TABLE cc_content', [])
  },
  verify(port) {
    port.execute('SELECT task_key, digest, part, payload FROM cc_task_content LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
