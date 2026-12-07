import { handler, rowsOf, text } from './support.ts'

type Input = Readonly<{
  tenant: string
  reason: string | null
  after: string | null
  limit: number
}>

const EXECUTION = 'execution'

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
  const paged = input.after === null ? [] : [input.after]
  const beyond = input.after === null ? '' : 'AND session > ?'
  const named = input.reason === null ? [] : [input.reason]
  const bound = BigInt(input.limit + 1)
  // A session with an execution record that is not settled is pending for `execution`: read from the head itself.
  const unsettled = `SELECT session FROM (SELECT DISTINCT session FROM er_execution
    WHERE tenant = ? AND settled IS NULL ${beyond} ORDER BY session LIMIT ?)`
  const indexed = `SELECT session FROM (SELECT DISTINCT session FROM sl_pending_idx
    WHERE tenant = ? ${input.reason === null ? '' : 'AND reason = ?'} ${beyond} ORDER BY session LIMIT ?)`
  const sources =
    input.reason === EXECUTION
      ? [{ sql: unsettled, params: [input.tenant, ...paged, bound] }]
      : [
          { sql: indexed, params: [input.tenant, ...named, ...paged, bound] },
          ...(input.reason === null
            ? [{ sql: unsettled, params: [input.tenant, ...paged, bound] }]
            : []),
        ]
  const rows = rowsOf(
    port,
    `${sources.map(source => source.sql).join(' UNION ')} ORDER BY session LIMIT ?`,
    [...sources.flatMap(source => source.params), bound],
  )
  return {
    sessions: rows.slice(0, input.limit).map(row => text(row['session'])),
    more: rows.length > input.limit,
  }
})
