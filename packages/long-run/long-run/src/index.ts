import type { LongRunReconciling, LongRuns, LongRunTelling } from '@omne-harness/long-run-contract'
import { createBooks } from './books.ts'
import type { Deps } from './deps.ts'
import { createOperations } from './long-runs.ts'
import { createTelling } from './telling.ts'

export type LongRunRegistry = Readonly<{
  longRuns: LongRuns
  telling: LongRunTelling
  reconciling: LongRunReconciling
  /** Another process may have opened a book of this tenant: which lines have one is read again. */
  forget(tenant: string): void
}>

export function createLongRuns(deps: Deps): LongRunRegistry {
  const books = createBooks(deps)
  const { forget, opened, ...telling } = createTelling(deps, books)
  return {
    longRuns: createOperations(deps, books, { lines: telling.lines, opened }),
    telling,
    reconciling: { reconcile: tenant => books.owed.reconcile(tenant) },
    forget,
  }
}
export type { Deps, LongRunLimits } from './deps.ts'
export type * from './ports.ts'
export * from './store.ts'
