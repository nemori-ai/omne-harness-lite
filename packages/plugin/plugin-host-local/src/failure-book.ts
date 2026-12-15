import { recentFailures, type Failure } from '@omne-harness/plugin-protocol'

export type FailureBook = Readonly<{
  told(tenant: string, name: string, failure: Failure): void
  /** The newest first. A tenant that does not hold it reads the same as of one that is not there. */
  of(tenant: string, name: string): readonly Failure[]
  forget(tenant: string, name: string): void
  /** This tenant holds these and no others now: what the rest left goes. */
  keep(tenant: string, names: readonly string[]): void
}>

/** What the code of each plugin of each tenant left lately, in this process; it is gone when the process is. */
export function createFailureBook(): FailureBook {
  const kept = new Map<string, readonly Failure[]>()
  const keyOf = (tenant: string, name: string) => `${tenant}\n${name}`
  return {
    told(tenant, name, failure) {
      const key = keyOf(tenant, name)
      kept.set(key, recentFailures(kept.get(key) ?? [], failure))
    },
    of: (tenant, name) => kept.get(keyOf(tenant, name)) ?? [],
    forget: (tenant, name) => void kept.delete(keyOf(tenant, name)),
    keep(tenant, names) {
      const held = new Set(names.map(name => keyOf(tenant, name)))
      for (const key of Array.from(kept.keys()))
        if (key.startsWith(`${tenant}\n`) && !held.has(key)) kept.delete(key)
    },
  }
}
