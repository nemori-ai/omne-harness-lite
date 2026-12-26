import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { EntryId, SessionId } from '@omne-harness/session-contract'
import { Folding } from './context-commits.ts'
import type { ReadRecords } from './context-record-log.ts'
import { sessionChains } from './followed-log.ts'

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>
type Folds = { through: EntryId | null; readonly scopes: Map<string, Folding> }

/** The context records of each session, folded as far as they were read: the next answer reads only what came after. */
export function foldedSessions<P>(
  readRecords: ReadRecords<P>,
  keyOf: (bound: Bound) => string | undefined,
) {
  const sessions = new Map<string, Folds>()
  const { serialize } = sessionChains()

  return {
    /** What `answer` says of the scopes of a session, folded through the log as it stands. */
    async current<T>(
      bound: Bound,
      answer: (scopes: ReadonlyMap<string, Folding>) => T,
    ): Promise<Outcome<T, string>> {
      const key = keyOf(bound)
      if (key === undefined) return fail('unminted tenant')
      return serialize(key, async () => {
        const folds = sessions.get(key) ?? { through: null, scopes: new Map<string, Folding>() }
        const read = await readRecords(bound, folds.through)
        if (read.kind === 'unavailable') return fail(read.diagnostic)
        for (const [ref, { records }] of read.scopes) {
          const folding = folds.scopes.get(ref) ?? new Folding()
          for (const record of records) folding.take(record)
          folds.scopes.set(ref, folding)
        }
        folds.through = read.through
        sessions.set(key, folds)
        return succeed(answer(folds.scopes))
      })
    },
    async forget(bound: Bound): Promise<void> {
      const key = keyOf(bound)
      if (key !== undefined) await serialize(key, async () => void sessions.delete(key))
    },
  }
}
