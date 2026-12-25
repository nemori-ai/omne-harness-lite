import type { HistoryEntry, SessionInputScope, WorkSnapshot } from '@omne-harness/session-contract'
import type { MemorySessionHistorySource } from '@omne-harness/session-contract/testing'

const READ: ReadonlySet<string> = new Set([
  'session.created',
  'intake.routed',
  'run.started',
  'run.attempt-started',
  'run.batch-taken',
  'history.annotated',
])

// The creation is by far the longest row, and only the digest of the whole log is taken over it.
const shortDigest = (row: HistoryEntry): HistoryEntry =>
  row.kind === 'session.created'
    ? Object.defineProperty({ ...row }, 'toJSON', { value: () => row.id })
    : row

/** The memory history of a session, for a test of very many commits: it is given only the rows it folds, and one log is read once. */
export function quickHistory(source: MemorySessionHistorySource): MemorySessionHistorySource {
  const held = new Map<string, ReturnType<MemorySessionHistorySource['read']>>()
  let facts = 0
  return {
    observe(observation) {
      facts += 1
      source.observe(observation)
    },
    admit(scope, input, admission) {
      facts += 1
      source.admit(scope, input, admission)
    },
    read(snapshot: WorkSnapshot, rows: readonly HistoryEntry[], scope: SessionInputScope) {
      const key = `${snapshot.session} ${String(rows.length)} ${String(facts)}`
      const read =
        held.get(key) ??
        source.read(snapshot, rows.filter(row => READ.has(row.kind)).map(shortDigest), scope)
      held.set(key, read)
      return { index: read.index, reads: { ...read.reads, scope } }
    },
  }
}
