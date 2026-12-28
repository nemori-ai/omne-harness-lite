import { listedOf } from './list-standing.ts'
import { handler, rowsOf, text } from './support.ts'

// Every session of a tenant with the commit sequence its log stands at, what the history search
// compares its index against, and the workspaces it has attached. One range scan of the directory rows; no entry is read.
type Input = Readonly<{ tenant: string; after: string | null; limit: number }>

const LIMIT = 20_000

export default handler('session.search-sessions', (raw, port) => {
  const input = raw as unknown as Input
  if (
    typeof input.tenant !== 'string' ||
    input.tenant === '' ||
    !(input.after === null || typeof input.after === 'string') ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > LIMIT
  )
    throw new Error('invalid input')
  const rows = rowsOf(
    port,
    `SELECT session, seq AS tail, lifecycle, title, attached FROM sl_session_list
      WHERE tenant = ? AND session > ? ORDER BY session LIMIT ?`,
    [input.tenant, input.after ?? '', BigInt(input.limit + 1)],
  )
  return {
    sessions: rows
      .slice(0, input.limit)
      .map(row => [
        text(row['session']),
        String(row['tail']),
        row['lifecycle'] === 'archived',
        listedOf(row)?.map(item => item.workspace) ?? null,
        row['title'] === null ? null : text(row['title']),
      ]),
    more: rows.length > input.limit,
  }
})
