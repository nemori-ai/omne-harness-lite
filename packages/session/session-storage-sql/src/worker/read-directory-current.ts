import type { JsonValue } from '@omne-harness/sql-contract'
import { SessionDirectoryCurrentSchema } from '../session-projection.ts'
import { handler, oneRow, rowsOf, text } from './support.ts'

// The tenant domain's copy of one session's projection rows, as the periodic reconcile reads it
// back to compare with what the session's own domain says should be there.
type Input = Readonly<{ tenant: string; session: string }>

const nullable = (cell: unknown): string | null =>
  cell === null || cell === undefined ? null : text(cell as never)

export default handler('session.directory-current', (raw, port) => {
  const input = raw as unknown as Input
  if (typeof input?.tenant !== 'string' || typeof input?.session !== 'string')
    throw new Error('invalid input')
  const scope = [input.tenant, input.session]
  const listed = oneRow(
    port,
    `SELECT tenant, session, created_at, last_activity_at, lifecycle, title, version, seq,
      relation_kind, parent, origin, root, depth, attendance, definition, pinned_at, background_calls,
      attached, selected_drb
      FROM sl_session_list WHERE tenant = ? AND session = ? LIMIT 1`,
    scope,
  )
  const archived = oneRow(
    port,
    'SELECT tenant, session, archived_at, archived_by FROM sl_session_archive WHERE tenant = ? AND session = ? LIMIT 1',
    scope,
  )
  const pending = rowsOf(
    port,
    'SELECT reason FROM sl_pending_idx WHERE tenant = ? AND session = ? ORDER BY reason LIMIT 33',
    scope,
  )
  const scopes = rowsOf(
    port,
    'SELECT scope, generation FROM sl_scope_idx WHERE tenant = ? AND session = ? ORDER BY scope LIMIT 257',
    scope,
  )
  const executions = rowsOf(
    port,
    `SELECT execution, session, run, position FROM sl_execution_session
      WHERE tenant = ? AND session = ? ORDER BY execution LIMIT 257`,
    scope,
  )
  return SessionDirectoryCurrentSchema.parse({
    kind: 'current',
    directory:
      listed === undefined
        ? null
        : {
            tenant: text(listed['tenant']),
            session: text(listed['session']),
            created_at: nullable(listed['created_at']),
            last_activity_at: nullable(listed['last_activity_at']),
            lifecycle: text(listed['lifecycle']),
            title: nullable(listed['title']),
            version: Number(listed['version']),
            seq: Number(listed['seq']),
            relation_kind: text(listed['relation_kind']),
            parent: nullable(listed['parent']),
            origin: nullable(listed['origin']),
            root: text(listed['root']),
            depth: Number(listed['depth']),
            attendance: text(listed['attendance']),
            definition: text(listed['definition']),
            pinned_at: nullable(listed['pinned_at']),
            background_calls: Number(listed['background_calls']),
            attached: nullable(listed['attached']),
            selected_drb: text(listed['selected_drb']),
          },
    archive:
      archived === undefined
        ? null
        : {
            tenant: text(archived['tenant']),
            session: text(archived['session']),
            archived_at: nullable(archived['archived_at']),
            archived_by: nullable(archived['archived_by']),
          },
    pending: pending.map(row => text(row['reason'])),
    scopes: scopes.map(row => ({
      scope: text(row['scope']),
      generation: text(row['generation']),
    })),
    executions: executions.map(row => ({
      tenant: input.tenant,
      execution: text(row['execution']),
      session: text(row['session']),
      run: text(row['run']),
      position: Number(row['position']),
    })),
  } satisfies JsonValue)
})
