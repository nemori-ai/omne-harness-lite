import { handler, rowsOf, text } from './support.ts'

// The keys of the requests a session's unsettled executions adopted for one model call: a request is kept
// under its reference, and a reference holds its call as one quoted element. The reader checks each key.
export default handler('execution-record.request-keys', (input, port) => {
  const read = input as Readonly<Record<string, unknown>> | null
  const [tenant, session, call] = [read?.['tenant'], read?.['session'], read?.['call']]
  if (typeof tenant !== 'string' || tenant === '') throw new Error('invalid input')
  if (typeof session !== 'string' || session === '') throw new Error('invalid input')
  if (typeof call !== 'string' || call === '') throw new Error('invalid input')
  const rows = rowsOf(
    port,
    `SELECT i.execution AS execution, i.item AS item FROM er_item i
      JOIN er_execution e ON e.tenant = i.tenant AND e.execution = i.execution
      WHERE i.tenant = ? AND e.session = ? AND e.settled IS NULL AND i.family = 'request'
      AND instr(i.item, ?) > 0 ORDER BY i.pub DESC LIMIT 4`,
    [tenant, session, JSON.stringify(call)],
  )
  const keys = rows.map(row => ({ execution: text(row['execution']), item: text(row['item']) }))
  return { kind: 'keys', keys }
})
