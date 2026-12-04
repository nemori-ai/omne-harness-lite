import { big, handler, oneRow } from './support.ts'

// Whether a tenant's directory moved since it was read: session count, the sum of commit sequences
// and the archived count; sequences only rise.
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
