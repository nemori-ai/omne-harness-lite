import type { JsonValue } from '@omne-harness/sql-contract'
import { FACT_COLUMNS, factOutput, factRows } from './fact-rows.ts'
import { big, oneRow, PAGE_ROWS, rowsOf, text, type Executor, type Row } from './support.ts'

const PUBLISHED_EXECUTIONS = 64

const parse = (cell: Row[string] | undefined): JsonValue =>
  cell === null || cell === undefined ? null : (JSON.parse(text(cell)) as JsonValue)

export function eventOutput(row: Row): JsonValue {
  const fact = factOutput(row)
  const event = (fact.event ?? {}) as Readonly<Record<string, JsonValue>>
  return {
    sequence: fact.sequence,
    published: String(big(row['pub'])),
    ord: fact.ord,
    kind: fact.kind,
    kinds: fact.kinds,
    source: event['source'] ?? null,
    consequences: event['consequences'] ?? null,
    control: event['control'] ?? null,
    batch: event['batch'] ?? null,
    body: fact.body,
  }
}

/** Ordered by place in the publication, which is the order of the events too: by `eseq` the planner walks them all. */
export const PUBLISHED_EVENTS = `SELECT ${FACT_COLUMNS} FROM er_fact
  WHERE tenant = ? AND execution = ? AND session = ? AND pub = ? AND eseq IS NOT NULL
  ORDER BY ord LIMIT ?`

// `+`: an index in the order of executions would answer DISTINCT by walking every event of the tenant.
export const PUBLISHED_TO = `SELECT DISTINCT +execution AS execution FROM er_fact
  WHERE tenant = ? AND session = ? AND pub = ? AND eseq IS NOT NULL LIMIT ?`

export const headOf = (head: Row) => ({
  revision: text(head['revision']),
  receipt: parse(head['receipt']),
  emittedThrough: text(head['emitted_through']),
  ended: parse(head['ended']),
})

// For every execution one publication touched: its head and the events the publication added, as
// a read of the execution's events would give them; null where the execution holds no events now.
export function publishedEvents(
  port: Executor,
  scope: Readonly<{ tenant: string; session: string }>,
  pub: bigint,
  executions: readonly string[],
): JsonValue | undefined {
  const named = new Set(executions)
  const added = rowsOf(port, PUBLISHED_TO, [
    scope.tenant,
    scope.session,
    pub,
    BigInt(PUBLISHED_EXECUTIONS + 1),
  ])
  if (added.length > PUBLISHED_EXECUTIONS) return undefined
  for (const row of added) named.add(text(row['execution']))
  const touched = [...named].map(execution => {
    const head = oneRow(
      port,
      `SELECT revision, receipt, emitted_through, ended, settled FROM er_execution
        WHERE tenant = ? AND execution = ? AND session = ? LIMIT 1`,
      [scope.tenant, execution, scope.session],
    )
    if (head === undefined || head['settled'] !== null) return { execution, page: null }
    const rows = factRows(port, PUBLISHED_EVENTS, [
      scope.tenant,
      execution,
      scope.session,
      pub,
      BigInt(PAGE_ROWS + 1),
    ])
    if (rows.length > PAGE_ROWS) return { execution, page: null }
    return {
      execution,
      page: { kind: 'events', ...headOf(head), events: rows.map(eventOutput), next: null },
    }
  })
  return touched
}
