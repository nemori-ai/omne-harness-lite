import { handler, rowsOf, text } from './support.ts'

type Input = Readonly<{ tenant: string; session: string; after: string | null; limit: number }>

// The executions a session's own domain index holds, read a page at a time: what the tenant view
// lists for it, repaired by the periodic reconcile when a projection was lost.
export default handler('session.execution-index-scan', (raw, port) => {
  const input = raw as unknown as Input
  if (typeof input?.tenant !== 'string' || input.tenant === '') throw new Error('invalid input')
  if (typeof input.session !== 'string' || input.session === '') throw new Error('invalid input')
  if (input.after !== null && typeof input.after !== 'string') throw new Error('invalid input')
  const limit = input.limit
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error('invalid input')
  const rows = rowsOf(
    port,
    `SELECT execution, session, run, position FROM sl_execution_idx
      WHERE tenant = ? AND session = ? AND execution > ? ORDER BY execution LIMIT ?`,
    [input.tenant, input.session, input.after ?? '', BigInt(limit)],
  )
  return {
    executions: rows.map(row => ({
      tenant: input.tenant,
      execution: text(row['execution']),
      session: text(row['session']),
      run: text(row['run']),
      position: Number(row['position']),
    })),
  }
})
