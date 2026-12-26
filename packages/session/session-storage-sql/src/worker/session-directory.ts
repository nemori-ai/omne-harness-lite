import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  SESSION_DIRECTORY,
  SESSION_DIRECTORY_PROTOCOL,
  SessionDirectoryFactsSchema,
  type SessionDirectoryOperation,
} from '../session-projection.ts'

const DIRECTORY_COLUMNS =
  'tenant, session, created_at, last_activity_at, lifecycle, title, version, seq, relation_kind, parent, origin, root, depth, attendance, definition, pinned_at, background_calls, attached, selected_drb'

function apply(port: Parameters<ParticipantModule['execute']>[1], op: SessionDirectoryOperation) {
  switch (op.kind) {
    case 'directory': {
      const { row } = op
      port.execute(
        `INSERT OR REPLACE INTO sl_session_list (${DIRECTORY_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.tenant,
          row.session,
          row.created_at,
          row.last_activity_at,
          row.lifecycle,
          row.title,
          row.version,
          row.seq,
          row.relation_kind,
          row.parent,
          row.origin,
          row.root,
          row.depth,
          row.attendance,
          row.definition,
          row.pinned_at,
          row.background_calls,
          row.attached,
          row.selected_drb,
        ],
      )
      return
    }
    case 'directory-remove':
      port.execute('DELETE FROM sl_session_list WHERE tenant = ? AND session = ?', [
        op.tenant,
        op.session,
      ])
      return
    case 'archive':
      port.execute(
        'INSERT OR REPLACE INTO sl_session_archive (tenant, session, archived_at, archived_by) VALUES (?, ?, ?, ?)',
        [op.row.tenant, op.row.session, op.row.archived_at, op.row.archived_by],
      )
      return
    case 'archive-remove':
      port.execute('DELETE FROM sl_session_archive WHERE tenant = ? AND session = ?', [
        op.tenant,
        op.session,
      ])
      return
    case 'pending':
      port.execute(
        'INSERT OR IGNORE INTO sl_pending_idx (tenant, reason, session) VALUES (?, ?, ?)',
        [op.row.tenant, op.row.reason, op.row.session],
      )
      return
    case 'pending-remove':
      port.execute('DELETE FROM sl_pending_idx WHERE tenant = ? AND reason = ? AND session = ?', [
        op.row.tenant,
        op.row.reason,
        op.row.session,
      ])
      return
    case 'execution':
      port.execute(
        'INSERT OR REPLACE INTO sl_execution_session (tenant, execution, session, run, position) VALUES (?, ?, ?, ?, ?)',
        [op.row.tenant, op.row.execution, op.row.session, op.row.run, BigInt(op.row.position)],
      )
      return
    case 'scope':
      port.execute(
        'INSERT OR IGNORE INTO sl_scope_idx (tenant, scope, session, generation) VALUES (?, ?, ?, ?)',
        [op.row.tenant, op.row.scope, op.row.session, op.row.generation],
      )
      return
    case 'scope-remove':
      port.execute('DELETE FROM sl_scope_idx WHERE tenant = ? AND scope = ? AND session = ?', [
        op.row.tenant,
        op.row.scope,
        op.row.session,
      ])
      return
  }
}

const participant: ParticipantModule = {
  participant: SESSION_DIRECTORY,
  protocol: SESSION_DIRECTORY_PROTOCOL,
  execute(facts, port) {
    const parsed = SessionDirectoryFactsSchema.safeParse(facts)
    if (!parsed.success)
      return { kind: 'unsupported', basis: { reason: 'not a directory projection' } }
    for (const op of parsed.data.ops) apply(port, op)
    return { kind: 'participated', response: { kind: 'projected', count: parsed.data.ops.length } }
  },
}
export default participant
