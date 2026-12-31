import type { ChangeListener } from './change-observation.ts'

/** What tells whoever watches one thing of a tenant that it was written: the source of a change observation. */
export type ChangeFeed = Readonly<{
  changed(tenant: string, thing: string): void
  /** Another process wrote something of the tenant: every watcher of the tenant reads again, whatever it watches. */
  changedTenant(tenant: string): void
  subscribe(tenant: string, thing: string, listener: ChangeListener): () => void
  close(): void
}>

/** It lives in memory: a watcher that comes later reads the thing itself, it is told nothing of the past. */
export function createChangeFeed(): ChangeFeed {
  const watching = new Map<string, Map<string, Set<ChangeListener>>>()
  const told = (tell: () => void): void => {
    try {
      tell()
    } catch {
      return
    }
  }
  const tell = (listeners: Iterable<ChangeListener>): void => {
    for (const listener of listeners) told(() => listener.changed())
  }
  return {
    changed(tenant, thing) {
      tell(watching.get(tenant)?.get(thing) ?? [])
    },
    changedTenant(tenant) {
      for (const listeners of watching.get(tenant)?.values() ?? []) tell(listeners)
    },
    subscribe(tenant, thing, listener) {
      const things = watching.get(tenant) ?? new Map<string, Set<ChangeListener>>()
      watching.set(tenant, things)
      const listeners = things.get(thing) ?? new Set()
      things.set(thing, listeners)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && things.get(thing) === listeners) things.delete(thing)
        if (things.size === 0 && watching.get(tenant) === things) watching.delete(tenant)
      }
    },
    close() {
      const all = [...watching.values()].flatMap(things =>
        [...things.values()].flatMap(listeners => [...listeners]),
      )
      watching.clear()
      for (const listener of all) told(() => listener.closed())
    },
  }
}
