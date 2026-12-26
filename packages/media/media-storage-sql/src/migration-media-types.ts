import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MEDIA_TYPES } from './schema.ts'

const PAGE = 1000

/** One live object for each digest and media type: the same bytes of two types are two objects. */
export default {
  ...MEDIA_TYPES,
  up(port) {
    port.execute('ALTER TABLE md_objects ADD COLUMN media_type TEXT', [])
    let after = ''
    for (;;) {
      const { rows } = port.execute(
        'SELECT key, record FROM md_objects WHERE key > ? ORDER BY key LIMIT ?',
        [after, PAGE],
      )
      for (const [key, record] of rows) {
        const { mediaType } = JSON.parse(String(record)) as { mediaType: string }
        after = String(key)
        port.execute('UPDATE md_objects SET media_type = ? WHERE key = ?', [mediaType, after])
      }
      if (rows.length < PAGE) break
    }
    port.execute('DROP INDEX md_objects_live', [])
    port.execute(
      "CREATE UNIQUE INDEX md_objects_live ON md_objects(digest, media_type) WHERE state IN ('staged', 'held')",
      [],
    )
  },
  verify(port) {
    port.execute('SELECT media_type FROM md_objects LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
