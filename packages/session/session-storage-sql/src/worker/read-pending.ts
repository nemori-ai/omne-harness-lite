import { handler, rowsOf, text } from './support.ts'

// The sessions with something to move, from the tenant domain's projection alone: the reasons the
// session commits left behind, 'execution' included when a call of the session is not settled yet.
type Input = Readonly<{
  tenant: string
  reason: string | null
  after: string | null
  limit: number
}>

export default handler('session.pending', (raw, port) => {
  const input = raw as unknown as Input
  if (
    typeof input.tenant !== 'string' ||
    input.tenant === '' ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 1000
  )
    throw new Error('invalid input')
  const beyond = input.after === null ? '' : 'AND session > ?'
  const named = input.reason === null ? [] : [input.reason]
  const bound = BigInt(input.limit + 1)
  const rows = rowsOf(
    port,
    `SELECT DISTINCT session FROM sl_pending_idx
      WHERE tenant = ? ${input.reason === null ? '' : 'AND reason = ?'} ${beyond}
      ORDER BY session LIMIT ?`,
    [input.tenant, ...named, ...(input.after === null ? [] : [input.after]), bound],
  )
  return {
    sessions: rows.slice(0, input.limit).map(row => text(row['session'])),
    more: rows.length > input.limit,
  }
})
