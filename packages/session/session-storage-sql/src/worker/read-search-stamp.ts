import { big, handler, oneRow } from './support.ts'

// Whether the directory of a tenant moved since it was read: how many sessions it lists, the sum
// of their commit sequences, how many are archived. Sequences only rise, so equal stamps are equal
// directories.
export default handler('session.search-stamp', (raw, port) => {
  const { tenant } = raw as unknown as { tenant: unknown }
  if (typeof tenant !== 'string' || tenant === '') throw new Error('invalid input')
  const heads = oneRow(
    port,
    'SELECT COUNT(*) AS n, COALESCE(SUM(seq), 0) AS total FROM sl_session_list WHERE tenant = ? LIMIT 1',
    [tenant],
  )
  const archived = oneRow(
    port,
    "SELECT COUNT(*) AS n FROM sl_session_list WHERE tenant = ? AND lifecycle = 'archived' LIMIT 1",
    [tenant],
  )
  return {
    sessions: Number(big(heads?.['n'] ?? 0n)),
    total: String(big(heads?.['total'] ?? 0n)),
    archived: Number(big(archived?.['n'] ?? 0n)),
  }
})
