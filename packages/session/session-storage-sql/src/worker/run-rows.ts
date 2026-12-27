import type { DurableEvidence, RunId, SessionAttemptRecord } from '@omne-harness/session-contract'
import {
  evidenceOf,
  readable,
  rowEvidence,
  type Planted,
  type Reader,
  type Scope,
} from './history-rows.ts'
import { text } from './support.ts'

export type Start = Readonly<{ run: RunId; started: DurableEvidence }>

export type AttemptRow = Readonly<{
  run: unknown
  attempt: unknown
  ordinal: string
  started: DurableEvidence
  grant?: DurableEvidence
}>

export const startOf = (scope: Scope, row: Planted): Start =>
  Object.freeze({
    run: row.data['run'] as RunId,
    started: Object.freeze(rowEvidence(scope, row)),
  })

export function attemptRowOf(scope: Scope, row: Planted): AttemptRow {
  const { data } = row
  return Object.freeze({
    run: data['run'],
    attempt: data['attempt'],
    ordinal: String(data['ordinal']),
    started: Object.freeze(rowEvidence(scope, row)),
    ...(row.grant === undefined ? {} : { grant: Object.freeze(row.grant) }),
  })
}

export const attemptIn = (execution: string, row: AttemptRow): SessionAttemptRecord =>
  Object.freeze({
    run: row.run as never,
    attempt: row.attempt as never,
    execution,
    ordinal: row.ordinal,
    started: row.started,
    ...(row.grant === undefined ? {} : { grant: row.grant }),
  })

export function grantsAfter(
  read: Reader,
  scope: Scope,
  from: bigint,
  upto?: bigint,
): ReadonlyMap<string, DurableEvidence> {
  const bounded = upto === undefined ? '' : ' AND position <= ?'
  const bounds = upto === undefined ? [from] : [from, upto]
  const rows = read(
    `SELECT position, grant FROM sl_attempt_grant
      WHERE tenant = ? AND session = ? AND position > ?${bounded}
      ORDER BY position LIMIT ?`,
    [scope.tenant, scope.session, ...bounds],
  )
  const grants = new Map<string, DurableEvidence>()
  for (const row of rows) {
    const grant = evidenceOf(readable(row['grant']))
    if (grant !== null) grants.set(text(row['position']), grant)
  }
  return grants
}
