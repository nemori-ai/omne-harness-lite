import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

type Copy = (table: string, where: string, params: SQLInputValue[]) => number

const VIEW = 'SELECT 1 FROM target.sl_model_view AS v WHERE v.tenant = ? AND v.session <> ?'

/** A fork reads the rows before its point under the name of its source; in a domain of its own it
 *  keeps them. The content they name by digest moves with the rest of what the session names. */
export function copyForkPrefix(
  db: DatabaseSync,
  at: Readonly<{ tenant: string; session: string }>,
  copy: Copy,
): number {
  const { tenant, session } = at
  const forkOf = (of: string) =>
    db
      .prepare('SELECT src_session, position FROM main.sl_fork WHERE tenant = ? AND session = ?')
      .get(tenant, of)
  const fork = forkOf(session)
  if (fork === undefined) return 0
  const source = String(fork['src_session'])
  let rows = 0
  let above: SQLInputValue = 0
  const segments = db
    .prepare(
      'SELECT upto, src_session, src_epoch FROM main.sl_view_segment WHERE tenant = ? AND session = ? ORDER BY upto',
    )
    .all(tenant, session)
  for (const piece of segments) {
    const key = [tenant, String(piece['src_session']), String(piece['src_epoch'])]
    const upto = piece['upto'] as SQLInputValue
    rows += copy(
      'sl_model_view',
      'tenant = ? AND session = ? AND epoch = ? AND seq > ? AND seq <= ?',
      [...key, above, upto],
    )
    rows += copy(
      'sl_model_provenance',
      `tenant = ? AND session = ? AND epoch = ? AND EXISTS (${VIEW} AND v.session = sl_model_provenance.session AND v.epoch = sl_model_provenance.epoch AND v.entry = sl_model_provenance.entry)`,
      [...key, tenant, session],
    )
    above = upto
  }
  const older = forkOf(source)
  const owners: [string, SQLInputValue, SQLInputValue][] = [
    [source, (older?.['position'] ?? 0) as SQLInputValue, fork['position'] as SQLInputValue],
  ]
  if (older !== undefined) {
    owners.push([String(older['src_session']), 0, older['position'] as SQLInputValue])
    rows += copy('sl_fork', 'tenant = ? AND session = ?', [tenant, source])
  }
  for (const [owner, lower, upper] of owners) {
    rows += copy(
      'sl_entry',
      `tenant = ? AND session = ? AND position > ? AND position <= ? AND EXISTS (${VIEW} AND CAST(v.entry AS INTEGER) = sl_entry.position)`,
      [tenant, owner, lower, upper, tenant, session],
    )
    rows += copy(
      'sl_message_pairing',
      `tenant = ? AND session = ? AND CAST(result AS INTEGER) > ? AND CAST(result AS INTEGER) <= ? AND EXISTS (${VIEW} AND v.entry = sl_message_pairing.result)`,
      [tenant, owner, lower, upper, tenant, session],
    )
  }
  return rows
}
