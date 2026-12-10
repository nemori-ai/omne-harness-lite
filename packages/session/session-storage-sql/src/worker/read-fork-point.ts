import {
  FORK_SETTLED_WINDOW,
  forkPointAtEnd,
  forkPointBefore,
  type ForkPoint,
} from '@omne-harness/session-contract'
import { forkOf, forkRowText, viewOf } from './fork.ts'
import {
  big,
  handler,
  oneRow,
  rowsOf,
  scopeOf,
  text,
  type Executor,
  type Scope,
} from './support.ts'

/** The newest rows looked at for the asking message: the call it made reads its point soon after the step. */
export const FORK_POINT_WINDOW = 64

type Asked = Readonly<{ scope: Scope; epoch: string; forked: bigint; tail: string }>

function before({ scope, epoch, forked, tail }: Asked, port: Executor, asking: string) {
  // Only a row the session wrote itself can be its asking message: its entry lies above the fork.
  const newest = rowsOf(
    port,
    `SELECT seq, CASE WHEN json_valid(message) THEN json_extract(message, '$.role')
      ELSE 'compaction' END AS role, CASE WHEN json_valid(message)
      THEN json_extract(message, '$.id') ELSE NULL END AS id FROM sl_model_view
      WHERE tenant = ? AND session = ? AND epoch = ? AND CAST(entry AS INTEGER) > ?
      ORDER BY seq DESC LIMIT ?`,
    [scope.tenant, scope.session, epoch, forked, BigInt(FORK_POINT_WINDOW)],
  )
  const row = newest.find(each => each['id'] === asking)
  const found = row === undefined ? undefined : { seq: String(row['seq']), role: text(row['role']) }
  return forkPointBefore(epoch, found, tail)
}

function atEnd({ scope, epoch, tail }: Asked, port: Executor): ForkPoint | null {
  const view = viewOf(port, scope, epoch)
  const upper = view.upper()
  const window = BigInt(FORK_SETTLED_WINDOW)
  const from = upper > window ? upper - window : 0n
  const rows = view.rows(from, upper, FORK_SETTLED_WINDOW, 'seq, message')
  const newest = rows.map(row => forkRowText(text(row['message'])))
  return forkPointAtEnd(epoch, { upper: String(upper), rows: newest }, tail)
}

function askedOf(raw: unknown) {
  const scope = scopeOf(raw)
  const asking = (raw as Readonly<Record<string, unknown>> | null)?.['asking']
  if (scope === null || asking === '' || (typeof asking !== 'string' && asking !== null))
    throw new Error('invalid input')
  return { scope, asking }
}

function forkPoint(raw: unknown, port: Executor) {
  const { scope, asking } = askedOf(raw)
  const bind = [scope.tenant, scope.session]
  const journal = oneRow(
    port,
    'SELECT epoch FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    bind,
  )
  if (journal === undefined) return { kind: 'absent' }
  const forked = forkOf(port, scope)?.position ?? 0n
  const head = oneRow(
    port,
    'SELECT COALESCE(MAX(position), ?) AS p FROM sl_entry WHERE tenant = ? AND session = ? LIMIT 1',
    [forked, ...bind],
  )
  const tail = String(big(head?.['p'] ?? forked))
  const asked = { scope, epoch: text(journal['epoch']), forked, tail }
  const point = asking === null ? atEnd(asked, port) : before(asked, port, asking)
  return point === null ? { kind: 'none' } : { kind: 'point', point }
}

export default handler('session.fork-point', forkPoint)
