import { handler, rowsOf, text } from './support.ts'

type Input = Readonly<{ tenant: string; after: string | null; limit: number }>

// The sessions the tenant view lists, read a page at a time: the ones the periodic reconcile checks
// against what each session's own domain says should be there.
export default handler('session.directory-scan', (raw, port) => {
  const input = raw as unknown as Input
  if (typeof input?.tenant !== 'string' || input.tenant === '') throw new Error('invalid input')
  if (input.after !== null && typeof input.after !== 'string') throw new Error('invalid input')
  const limit = input.limit
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('invalid input')
  const rows = rowsOf(
    port,
    'SELECT session FROM sl_session_list WHERE tenant = ? AND session > ? ORDER BY session LIMIT ?',
    [input.tenant, input.after ?? '', BigInt(limit)],
  )
  return { sessions: rows.map(row => text(row['session'])) }
})
