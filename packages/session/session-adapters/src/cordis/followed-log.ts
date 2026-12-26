import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>

/** How far this process has read each session's log: another process's commits send it no notice. */
export type FollowedLog = Readonly<{
  follow(key: string, revision: string): void
  /** Whether the log may hold commits not read here: `revision` is more than `step` past the one read through, or unknown. */
  behind(key: string, revision: string, step: bigint): boolean
  forget(key: string): void
}>

const revisionOf = (revision: string): bigint | undefined =>
  /^\d+$/u.test(revision) ? BigInt(revision) : undefined

export function followedLog(): FollowedLog {
  const through = new Map<string, bigint>()
  return {
    follow(key, revision) {
      const at = revisionOf(revision)
      const was = through.get(key)
      if (at !== undefined && (was === undefined || at > was)) through.set(key, at)
    },
    behind(key, revision, step) {
      const at = revisionOf(revision)
      const was = through.get(key)
      return at === undefined || was === undefined || at > was + step
    },
    forget: key => void through.delete(key),
  }
}

/** One chain of tasks per session, so what follows a log runs in the order it was asked for; `settled` waits for all. */
export function sessionChains() {
  const chains = new Map<string, Promise<void>>()
  function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = chains.get(key) ?? Promise.resolve()
    const next = previous.then(task)
    const settled = next.then(
      () => undefined,
      () => undefined,
    )
    chains.set(key, settled)
    void settled.then(() => {
      if (chains.get(key) === settled) chains.delete(key)
    })
    return next
  }
  const settled = async (): Promise<void> => {
    await Promise.all(chains.values())
  }
  return { serialize, settled }
}

export const sameSession = (left: Bound, right: Bound): boolean =>
  left.session === right.session && tenantEquals(left.tenant, right.tenant)

/** Whether this process holds an open scope of the session, and so has something a missed commit leaves stale. */
export function holdsOpen(
  index: ReadonlyMap<string, Bound>,
  states: ReadonlyMap<string, Readonly<{ phase: string }>>,
  bound: Bound,
): boolean {
  for (const [ref, owner] of index)
    if (sameSession(owner, bound) && states.get(ref)?.phase === 'open') return true
  return false
}

/** Reads the log again, in the session's order, unless it was read through `revision` meanwhile; follows it on success. */
export function readThroughOf<S extends Readonly<{ kind: string }>>(
  log: FollowedLog,
  serialize: (key: string, task: () => Promise<S>) => Promise<S>,
  sync: (bound: Bound) => Promise<S>,
  synced: S,
) {
  return (bound: Bound, key: string, revision: string, step: bigint): Promise<S> =>
    serialize(key, async () => {
      if (!log.behind(key, revision, step)) return synced
      const read = await sync(bound)
      if (read.kind === synced.kind) log.follow(key, revision)
      return read
    })
}
