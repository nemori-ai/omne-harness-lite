import { relatedOf, type ForkPoint } from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/sql-contract'
import { encodeValue } from '../codec.ts'
import { modelViewPrefix } from '../model-view-identity.ts'
import { journalOf } from './command-reads.ts'
import { flattened, forkFacts, originOfSource, SegmentUnreadable } from './fork.ts'
import { parsedSnapshots } from './parsed-snapshots.ts'
import { handler, scopeOf, type Executor, type Scope } from './support.ts'

const COUNT = /^[1-9][0-9]*$/u

function pointOf(raw: unknown): ForkPoint | null {
  const fork = (raw as Readonly<Record<string, unknown>> | null)?.['fork'] ?? null
  if (fork === null) return null
  const point = fork as Readonly<Record<string, unknown>>
  const { epoch, upper, position } = point
  if (typeof epoch !== 'string' || typeof upper !== 'string' || typeof position !== 'string')
    throw new Error('invalid input')
  return point as unknown as ForkPoint
}

function startOf(port: Executor, scope: Scope, point: ForkPoint): JsonValue {
  const prefix = modelViewPrefix(scope.tenant, scope.session)
  if (!point.epoch.startsWith(prefix) || !COUNT.test(point.upper)) return null
  try {
    const epoch = point.epoch.slice(prefix.length)
    const pieces = flattened(port, scope, epoch, BigInt(point.upper))
    return {
      origin: originOfSource(port, scope, epoch),
      pieces: pieces.map(piece => ({ ...piece, upto: String(piece.upto) })),
    }
  } catch (error) {
    if (error instanceof SegmentUnreadable) return null
    throw error
  }
}

/** The other end of a relation as its own domain holds it now, with the facts of a fork point on it. */
export default handler('session.related', (raw, port) => {
  const scope = scopeOf(raw)
  if (scope === null) throw new Error('invalid input')
  const point = pointOf(raw)
  const journal = journalOf(port as never, scope, parsedSnapshots.covering)
  if (journal === null) return { kind: 'absent' }
  if ('kind' in journal) return { kind: 'unreadable' }
  const related = encodeValue(relatedOf(journal.work))
  if (point === null) return { kind: 'related', related, fork: null, start: null }
  const running = journal.work.run.kind === 'active'
  const source = { session: scope.session, epoch: journal.epoch, running }
  const facts = forkFacts(port, scope.tenant, source, point)
  return {
    kind: 'related',
    related,
    fork: facts === null ? null : encodeValue(facts),
    start: facts === null ? null : startOf(port, scope, point),
  }
})
