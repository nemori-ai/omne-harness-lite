import { entryEvidence, plant } from './history-rows.ts'
import { big, handler, oneRow, scopeOf } from './support.ts'

export default handler('session.execution-run-end', (input, port) => {
  const scope = scopeOf(input)
  const execution = (input as Readonly<Record<string, unknown>>)['execution']
  if (scope === null || typeof execution !== 'string' || execution === '')
    throw new Error('invalid input')
  const start = oneRow(
    port,
    'SELECT position FROM sl_execution_idx WHERE tenant = ? AND execution = ? AND session = ? LIMIT 1',
    [scope.tenant, execution, scope.session],
  )
  if (start === undefined) return { kind: 'unknown' }
  const row = oneRow(
    port,
    `SELECT position, revision, entry FROM sl_entry
      WHERE tenant = ? AND session = ? AND kind = 'run.terminal' AND position > ?
      ORDER BY position LIMIT 1`,
    [scope.tenant, scope.session, big(start['position'])],
  )
  // A session runs one Run at a time: the first end after a start is the end of that Run.
  return row === undefined
    ? { kind: 'open' }
    : {
        kind: 'ended',
        evidence: { ...entryEvidence(scope.tenant, scope.session, plant(row).entry) },
      }
})
