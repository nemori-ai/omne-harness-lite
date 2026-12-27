import { plant } from './history-rows.ts'
import { big, oneRow, type Executor, type Scope } from './support.ts'

const BEGINS_AN_EPOCH = ['message.compaction', 'session.model-projected', 'session.opened'] as const

/** The session of a thread that was current at a position. Null: the first one, which no entry opens. */
export function segmentAt(
  port: Executor,
  scope: Scope,
  position: bigint,
): Readonly<{ from: bigint; ordinal: number }> | null {
  const row = oneRow(
    port,
    `SELECT position, revision, entry FROM sl_entry
      WHERE tenant = ? AND session = ? AND kind = 'session.opened' AND position <= ?
      ORDER BY position DESC LIMIT 1`,
    [scope.tenant, scope.session, position],
  )
  if (row === undefined) return null
  const { ordinal } = plant(row).data
  if (typeof ordinal !== 'number')
    throw new TypeError('a session was opened without its place in the thread')
  return { from: big(row['position']), ordinal }
}

/** The place in the thread of entries asked for in log order: the log is read again only where the next session was opened. */
export function segmentsAlong(port: Executor, scope: Scope): (position: bigint) => number {
  let held: Readonly<{ ordinal: number; upto: bigint | null }> | null = null
  return position => {
    if (held !== null && (held.upto === null || position < held.upto)) return held.ordinal
    const next = oneRow(
      port,
      `SELECT position FROM sl_entry WHERE tenant = ? AND session = ? AND kind = 'session.opened'
        AND position > ? ORDER BY position LIMIT 1`,
      [scope.tenant, scope.session, position],
    )
    const upto = next === undefined ? null : big(next['position'])
    held = { ordinal: segmentAt(port, scope, position)?.ordinal ?? 1, upto }
    return held.ordinal
  }
}

/** Where the entries of one session of a thread lie: past `above`, and up to `upto` when another followed it. Null: there is none. */
export function segmentBounds(
  port: Executor,
  scope: Scope,
  ordinal: number,
): Readonly<{ above: bigint; upto: bigint | null }> | null {
  const [own, next] = [ordinal, ordinal + 1].map(nth => {
    if (nth === 1) return 1n
    const row = oneRow(
      port,
      `SELECT position FROM sl_entry WHERE tenant = ? AND session = ? AND kind = 'session.opened'
        ORDER BY position LIMIT 1 OFFSET ?`,
      [scope.tenant, scope.session, BigInt(nth - 2)],
    )
    return row === undefined ? null : big(row['position'])
  })
  if (own === null || own === undefined) return null
  return { above: own - 1n, upto: next === null || next === undefined ? null : next - 1n }
}

/** The epoch of the model view that stood right before a position. */
export function epochBefore(port: Executor, scope: Scope, position: bigint): string {
  const last = `COALESCE((SELECT MAX(position) FROM sl_entry
    WHERE tenant = ? AND session = ? AND kind = ? AND position < ?), 0)`
  const row = oneRow(
    port,
    `SELECT MAX(${BEGINS_AN_EPOCH.map(() => last).join(', ')}) AS p LIMIT 1`,
    BEGINS_AN_EPOCH.flatMap(kind => [scope.tenant, scope.session, kind, position]),
  )
  return `epoch:${String(big(row?.['p'] ?? 0n))}`
}
