import type { InstanceId, WorkspaceFileNews } from '@omne-harness/workspace-contract'

type Listener = Parameters<WorkspaceFileNews['subscribe']>[1]

/** Tells whoever listens in this process. It keeps nothing: what nobody listened to is gone. */
export function createFileNews(): WorkspaceFileNews {
  const listeners = new Map<InstanceId, Set<Listener>>()
  return {
    tell({ instance, change }) {
      for (const listener of listeners.get(instance) ?? [])
        try {
          listener(change)
        } catch {
          // One listener that fails does not keep the news from the others.
        }
    },
    subscribe(instance, listener) {
      const held = listeners.get(instance) ?? new Set<Listener>()
      const own: Listener = change => listener(change)
      held.add(own)
      listeners.set(instance, held)
      return () => {
        held.delete(own)
        if (held.size === 0 && listeners.get(instance) === held) listeners.delete(instance)
      }
    },
  }
}
