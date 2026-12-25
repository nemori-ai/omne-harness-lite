import type { GoalChanges } from '@omne-harness/goal'
import type { GoalChangeFeed, GoalChangeListener } from '@omne-harness/goal-access'

export type GoalChangePublisher = GoalChanges &
  GoalChangeFeed &
  Readonly<{
    /** Another process wrote a goal of the tenant: every watcher of the tenant reads again, whatever its line. */
    changedTenant(tenant: string): void
    close(): void
  }>

/** Says to whoever watches the goal of one line of work that it was written. It lives in memory: a watcher that comes later reads the goal, it is told nothing of the past. */
export function createGoalChangePublisher(): GoalChangePublisher {
  const watching = new Map<string, Map<string, Set<GoalChangeListener>>>()
  const told = (tell: () => void): void => {
    try {
      tell()
    } catch {
      return
    }
  }
  const tell = (listeners: Iterable<GoalChangeListener>): void => {
    for (const listener of listeners) told(() => listener.changed())
  }
  return {
    changed(tenant, line) {
      tell(watching.get(tenant)?.get(line) ?? [])
    },
    changedTenant(tenant) {
      for (const listeners of watching.get(tenant)?.values() ?? []) tell(listeners)
    },
    subscribe(tenant, line, listener) {
      const lines = watching.get(tenant) ?? new Map<string, Set<GoalChangeListener>>()
      watching.set(tenant, lines)
      const listeners = lines.get(line) ?? new Set()
      lines.set(line, listeners)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && lines.get(line) === listeners) lines.delete(line)
        if (lines.size === 0 && watching.get(tenant) === lines) watching.delete(tenant)
      }
    },
    close() {
      const all = [...watching.values()].flatMap(lines =>
        [...lines.values()].flatMap(listeners => [...listeners]),
      )
      watching.clear()
      for (const listener of all) told(() => listener.closed())
    },
  }
}
