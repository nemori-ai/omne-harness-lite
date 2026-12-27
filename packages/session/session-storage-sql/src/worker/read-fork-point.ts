import {
  FORK_SETTLED_WINDOW,
  forkPointAtEnd,
  forkPointBefore,
  type ForkPoint,
} from '@omne-harness/session-contract'
import { anchorOf, forkOf, viewOf } from './fork.ts'
import { readViewShape } from './model-view-shape.ts'
import { epochBefore, segmentAt } from './segments.ts'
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
/** How many sessions of the thread before the current one an asking message is looked for in. */
const SESSIONS_BACK = 8

type Asked = Readonly<{ scope: Scope; epoch: string; forked: bigint; tail: string }>

function askingRow({ scope, epoch, forked }: Asked, port: Executor, asking: string) {
  // Only a row the session wrote itself can be its asking message: its entry lies above the fork.
  const newest = rowsOf(
    port,
    `SELECT seq, json_extract(shape, '$.role') AS role, json_extract(shape, '$.id') AS id
      FROM sl_model_view
      WHERE tenant = ? AND session = ? AND epoch = ? AND CAST(entry AS INTEGER) > ?
      ORDER BY seq DESC LIMIT ?`,
    [scope.tenant, scope.session, epoch, forked, BigInt(FORK_POINT_WINDOW)],
  )
  const row = newest.find(each => each['id'] === asking)
  return row === undefined ? undefined : { seq: String(row['seq']), role: text(row['role']) }
}

/** What a session left in the background may ask after the next one was opened: its message stands in the last view of its own session. */
function before(asked: Asked, port: Executor, asking: string): ForkPoint | null {
  let { epoch } = asked
  for (let back = 0; back <= SESSIONS_BACK; back += 1) {
    const found = askingRow({ ...asked, epoch }, port, asking)
    if (found !== undefined) return forkPointBefore(epoch, found, asked.tail)
    const opened = segmentAt(port, asked.scope, anchorOf(epoch))
    if (opened === null) return null
    epoch = epochBefore(port, asked.scope, opened.from)
  }
  return null
}

function atEnd({ scope, epoch, tail }: Asked, port: Executor): ForkPoint | null {
  const view = viewOf(port, scope, epoch)
  const upper = view.upper()
  const window = BigInt(FORK_SETTLED_WINDOW)
  const from = upper > window ? upper - window : 0n
  const rows = view.rows(from, upper, FORK_SETTLED_WINDOW, 'seq, shape')
  const newest = rows.map(row => readViewShape(text(row['shape'])))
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
