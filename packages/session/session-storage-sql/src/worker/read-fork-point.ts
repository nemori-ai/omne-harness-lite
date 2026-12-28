import {
  FORK_SETTLED_WINDOW,
  forkPointAtEnd,
  forkPointBefore,
  type ForkPoint,
} from '@omne-harness/session-contract'
import { forkOf, viewOf } from './fork.ts'
import { readViewShape } from './model-view-shape.ts'
import { big, handler, oneRow, scopeOf, text, type Executor, type Scope } from './support.ts'

type Asked = Readonly<{ scope: Scope; epoch: string; forked: bigint; tail: string }>

/** The newest view that holds the asking message: rows stay, so it is there however far the thread has gone on. */
function before({ scope, forked, tail }: Asked, port: Executor, asking: string): ForkPoint | null {
  // Only a row the session wrote itself can be its asking message: its entry lies above the fork.
  const row = oneRow(
    port,
    `SELECT epoch, seq FROM sl_model_view
      WHERE tenant = ? AND session = ? AND json_extract(shape, '$.id') = ?
        AND json_extract(shape, '$.role') = 'assistant' AND CAST(entry AS INTEGER) > ?
      ORDER BY rowid DESC LIMIT 1`,
    [scope.tenant, scope.session, asking, forked],
  )
  if (row === undefined) return null
  const found = { seq: String(row['seq']), role: 'assistant' }
  return forkPointBefore(text(row['epoch']), found, tail)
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
