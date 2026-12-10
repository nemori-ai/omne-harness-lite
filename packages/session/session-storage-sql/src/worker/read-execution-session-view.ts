import { big, handler, oneRow, text } from './support.ts'

// The tenant domain's map from an execution to the session that holds it: a projection the
// directory writes from session commits, read by the stored side that routes a call.
export default handler('session.execution-session', (input, port) => {
  const value =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {}
  const { tenant, execution } = value
  if (
    typeof tenant !== 'string' ||
    tenant === '' ||
    typeof execution !== 'string' ||
    execution === ''
  )
    throw new Error('invalid input')
  const row = oneRow(
    port,
    'SELECT session, run, position FROM sl_execution_session WHERE tenant = ? AND execution = ? LIMIT 1',
    [tenant, execution],
  )
  return row === undefined
    ? null
    : {
        session: text(row['session']),
        run: text(row['run']),
        position: String(big(row['position'])),
      }
})
