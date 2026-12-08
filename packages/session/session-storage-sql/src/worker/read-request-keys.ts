import { handler, rowsOf, text } from './support.ts'

/** How many of the newest requests are looked at when no call is named. */
export const REQUEST_KEYS_A_READ = 16

// The newest keys of the requests a session's unsettled executions adopted, for one model call when it is named:
// a reference holds its call as one quoted element. The reader checks each key.
export default handler('execution-record.request-keys', (input, port) => {
  const read = input as Readonly<Record<string, unknown>> | null
  const [tenant, session, call] = [read?.['tenant'], read?.['session'], read?.['call']]
  if (typeof tenant !== 'string' || tenant === '') throw new Error('invalid input')
  if (typeof session !== 'string' || session === '') throw new Error('invalid input')
  if (call !== null && (typeof call !== 'string' || call === '')) throw new Error('invalid input')
  const named = call === null ? '' : 'AND instr(i.item, ?) > 0'
  const rows = rowsOf(
    port,
    `SELECT i.execution AS execution, i.item AS item FROM er_item i
      JOIN er_execution e ON e.tenant = i.tenant AND e.execution = i.execution
      WHERE i.tenant = ? AND e.session = ? AND e.settled IS NULL AND i.family = 'request'
      ${named} ORDER BY i.pub DESC LIMIT ?`,
    call === null
      ? [tenant, session, BigInt(REQUEST_KEYS_A_READ)]
      : [tenant, session, JSON.stringify(call), 4n],
  )
  const keys = rows.map(row => ({ execution: text(row['execution']), item: text(row['item']) }))
  return { kind: 'keys', keys }
})
