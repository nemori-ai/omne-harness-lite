import type { ObservedGovernanceScope } from '@omne-harness/governance-local'
import type { SqlStorage } from '@omne-harness/sql-contract'

/** The same storage, telling of each read of the handler that the store did not complete. */
export function notingRefusals<S extends Pick<SqlStorage, 'read'>>(
  storage: S,
  handler: Readonly<{ handler: string }> | undefined,
  refused: () => void,
): S {
  const read: SqlStorage['read'] = async (request, ...rest) => {
    const answer = await storage.read(request, ...rest)
    const output = answer.kind === 'read' ? (answer.output as { kind?: unknown } | null) : null
    if (request.handler === handler?.handler && output?.kind !== 'completed') refused()
    return answer
  }
  return Object.create(storage, { read: { value: read } }) as S
}

/** Whether a reader that opened on this epoch is left behind by what the scope is now; nothing when the scope could not be seen. */
export function leftBehind(epoch: string, now: ObservedGovernanceScope): boolean | undefined {
  if (now.kind === 'unavailable') return undefined
  return now.kind !== 'open' || now.epoch !== epoch
}
