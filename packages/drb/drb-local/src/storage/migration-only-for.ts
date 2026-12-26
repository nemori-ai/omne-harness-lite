import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { ONLY_FOR_MIGRATION, ROW_LIMIT } from './schema.ts'

const STATEMENTS = [
  'ALTER TABLE drb_drbs ADD COLUMN only_for TEXT',
  'ALTER TABLE drb_drbs ADD COLUMN unused INTEGER NOT NULL DEFAULT 0',
  'CREATE INDEX drb_drbs_only_for ON drb_drbs(state, only_for) WHERE only_for IS NOT NULL',
]

/** The one kind that gave directories when these rows were written. */
const DIRECTORIES = 'workspace'
type Ref = Readonly<{ kind: string; scope?: unknown }>
type Row = Readonly<{
  definition: Readonly<{ revision: number; members: readonly Readonly<{ ref: Ref }>[] }>
}>

const reads = ({ scope }: Ref): boolean =>
  typeof scope === 'object' &&
  scope !== null &&
  (scope as Readonly<{ readonly?: unknown }>).readonly === true

/** A member says since that it gives directories, and one for reading only which time it was marked: at the revision it stands at, beside what could be written there. */
function withMarks(record: string): string | null {
  const drb = JSON.parse(record) as Row
  const { definition } = drb
  const isPlace = ({ ref }: Readonly<{ ref: Ref }>) => ref.kind === DIRECTORIES
  if (!definition.members.some(isPlace)) return null
  const lets = definition.members
    .filter(each => isPlace(each) && !reads(each.ref))
    .map(each => each.ref)
  const mark = { no: definition.revision, lets }
  const members = definition.members.map(member =>
    isPlace(member)
      ? { ...member, directory: true, ...(reads(member.ref) ? { mark } : {}) }
      : member,
  )
  return JSON.stringify({ ...drb, definition: { ...definition, members } })
}

export default {
  ...ONLY_FOR_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
    let after = ''
    for (;;) {
      const { rows } = port.execute(
        'SELECT id, record FROM drb_drbs WHERE id > ? ORDER BY id LIMIT ?',
        [after, ROW_LIMIT],
      )
      for (const [id, record] of rows) {
        const changed = withMarks(String(record))
        if (changed !== null)
          port.execute('UPDATE drb_drbs SET record = ? WHERE id = ?', [changed, String(id)])
        after = String(id)
      }
      if (rows.length < ROW_LIMIT) return
    }
  },
  verify(port) {
    port.execute('SELECT only_for, unused FROM drb_drbs LIMIT 0', [])
    const found = port.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'drb_drbs_only_for'",
      [],
    ).rows
    return found.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'drb_drbs_only_for is missing' }
  },
} satisfies MigrationModule
