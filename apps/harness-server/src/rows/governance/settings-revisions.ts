import type { TenantGovernanceHost } from './tenant-host.ts'

type Host = Pick<TenantGovernanceHost, 'settings'>

export type SettingsRevisions = Readonly<{
  /** Told when the tenant's settings or secrets changed here or in another process. */
  changes(tenantRef: string, listener: () => void): () => void
  /** A stamp that moves at each such change; undefined when the tenant cannot be told. */
  stamp(tenantRef: string): string | undefined
  /** Reads the tenant's settings revision; listeners are told when it moved since last read. */
  refresh(tenantRef: string): Promise<void>
  refreshAll(): Promise<void>
  local(tenantRef: string): void
  close(): void
}>

/** What each process knows of a tenant's settings revision, read and written. A settings read keeps its ledger in the
 *  same domain without moving the revision, so following the revision never feeds itself. */
export function createSettingsRevisions(input: {
  host: Host
  read(tenantRef: string): Promise<string | undefined>
}): SettingsRevisions {
  const base = new Map<string, string>()
  const local = new Map<string, number>()
  const listeners = new Map<string, Set<() => void>>()
  const watching = new Set<string>()
  const stops = new Map<string, () => void>()
  let closed = false

  const notify = (tenantRef: string): void => {
    for (const listener of Array.from(listeners.get(tenantRef) ?? []))
      try {
        listener()
      } catch {
        continue
      }
  }

  const watch = (tenantRef: string): void => {
    if (closed || watching.has(tenantRef)) return
    watching.add(tenantRef)
    void input.host.settings(tenantRef).then(
      settings => {
        if (closed || settings === undefined) {
          watching.delete(tenantRef)
          return
        }
        stops.set(
          tenantRef,
          settings.changes.subscribe(() => bump(tenantRef)),
        )
      },
      () => {
        watching.delete(tenantRef)
      },
    )
  }

  const bump = (tenantRef: string): void => {
    local.set(tenantRef, (local.get(tenantRef) ?? 0) + 1)
    notify(tenantRef)
  }

  const refresh = async (tenantRef: string): Promise<void> => {
    const next = await input.read(tenantRef).catch(() => undefined)
    if (next === undefined) return
    const previous = base.get(tenantRef)
    if (previous === next) return
    base.set(tenantRef, next)
    if (previous !== undefined) notify(tenantRef)
  }

  return {
    changes(tenantRef, listener) {
      watch(tenantRef)
      const set = listeners.get(tenantRef) ?? new Set()
      set.add(listener)
      listeners.set(tenantRef, set)
      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(tenantRef) === set) listeners.delete(tenantRef)
      }
    },
    stamp(tenantRef) {
      if (closed) return undefined
      watch(tenantRef)
      return `${base.get(tenantRef) ?? ''}#${String(local.get(tenantRef) ?? 0)}`
    },
    refresh,
    async refreshAll() {
      const known = new Set([...base.keys(), ...local.keys(), ...listeners.keys(), ...watching])
      await Promise.all([...known].map(refresh))
    },
    local: bump,
    close() {
      closed = true
      for (const stop of stops.values()) stop()
      stops.clear()
      listeners.clear()
    },
  }
}
