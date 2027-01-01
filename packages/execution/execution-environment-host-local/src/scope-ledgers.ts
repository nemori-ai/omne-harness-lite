import type { RetainedProcessLedger } from '@omne-harness/execution-environment-contract'

type Watched = Readonly<{ ledger: RetainedProcessLedger; closing: Set<AbortSignal> }>

/** The ledger the last acquisition of each scope gave. It serves the processes of the scope that have none of their own. */
export function createScopeLedgers() {
  const watched = new Map<string, Watched>()
  return {
    of: (scope: string): RetainedProcessLedger | undefined => watched.get(scope)?.ledger,
    watch(scope: string, signal: AbortSignal, ledger: RetainedProcessLedger): void {
      const held = watched.get(scope)
      if (held?.ledger === ledger) held.closing.add(signal)
      else watched.set(scope, { ledger, closing: new Set([signal]) })
    },
    /** Lets the ledger go where the scope closed and nothing of it is left. True: something of it turned up. */
    async letGo(
      scope: string,
      left: () => boolean,
      readAll: () => Promise<boolean>,
    ): Promise<boolean> {
      const held = watched.get(scope)
      if (held === undefined || ![...held.closing].some(signal => signal.aborted)) return false
      if (left() || !(await readAll().catch(() => false))) return false
      if (left()) return true
      if (watched.get(scope) === held) watched.delete(scope)
      return false
    },
  }
}
