import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MODEL_VIEW_SHAPE_MIGRATION, viewShapeText } from './model-view-shape.ts'
import { viewMessageText } from './shared-messages.ts'
import { rowsOf, text } from './support.ts'

const PAGE = 500

const migration: MigrationModule = {
  ...MODEL_VIEW_SHAPE_MIGRATION,
  up(port) {
    port.execute("ALTER TABLE sl_model_view ADD COLUMN shape TEXT NOT NULL DEFAULT '{}'", [])
    for (let after = 0n; ;) {
      const rows = rowsOf(
        port,
        'SELECT rowid AS id, tenant, message FROM sl_model_view WHERE rowid > ? ORDER BY rowid LIMIT ?',
        [after, BigInt(PAGE)],
      )
      for (const row of rows) {
        after = BigInt(row['id'] as number | bigint)
        const message = viewMessageText(port, text(row['tenant']), text(row['message']))
        port.execute('UPDATE sl_model_view SET shape = ? WHERE rowid = ?', [
          viewShapeText(JSON.parse(message)),
          after,
        ])
      }
      if (rows.length < PAGE) break
    }
  },
  verify(port) {
    const table = rowsOf(
      port,
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'sl_model_view' LIMIT 1",
      [],
    )[0]
    return typeof table?.['sql'] === 'string' && /\bshape TEXT NOT NULL\b/u.test(table['sql'])
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'the model view rows have no shape' }
  },
}
export default migration
