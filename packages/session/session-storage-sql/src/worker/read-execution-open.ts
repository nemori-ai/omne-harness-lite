import type { JsonValue } from '@omne-harness/sql-contract'
import { sessionHead } from './fact-rows.ts'
import { handler, PAGE_ROWS, rowsOf, scopeOf, text } from './support.ts'

export default handler('execution-record.open-executions', (input, port) => {
  const scope = scopeOf(input)
  if (scope === null) throw new Error('invalid input')
  const after = (input as Readonly<Record<string, unknown>>)['after'] ?? null
  if (after !== null && (typeof after !== 'string' || after === ''))
    throw new Error('invalid input')
  const until = (input as Readonly<Record<string, unknown>>)['until'] ?? 'ended'
  if (until !== 'ended' && until !== 'settled') throw new Error('invalid input')
  const gate = sessionHead(port, scope)
  if (gate.kind !== 'held') return gate
  const rows = rowsOf(
    port,
    `SELECT execution, revision, receipt, emitted_through FROM er_execution
      WHERE tenant = ? AND session = ? AND execution > ? AND ${until} IS NULL
      ORDER BY execution LIMIT ?`,
    [scope.tenant, scope.session, after ?? '', PAGE_ROWS + 1],
  )
  const page = rows.slice(0, PAGE_ROWS)
  return {
    kind: 'open',
    published: String(gate.published),
    executions: page.map(row => ({
      execution: text(row['execution']),
      revision: text(row['revision']),
      receipt: JSON.parse(text(row['receipt'])) as JsonValue,
      emittedThrough: text(row['emitted_through']),
    })),
    next: rows.length > PAGE_ROWS ? text(page.at(-1)!['execution']) : null,
  }
})
