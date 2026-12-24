import type {
  FileNewsListener,
  InstanceId,
  WorkspaceFileNews,
} from '@omne-harness/workspace-contract'

/** One listener that fails does not keep the news from the others. */
function each(
  listeners: Iterable<FileNewsListener>,
  run: (listener: FileNewsListener) => void,
): void {
  for (const listener of listeners)
    try {
      run(listener)
    } catch {}
}

export type FileNewsFeed = WorkspaceFileNews & Readonly<{ close(): void }>

/** Tells whoever listens in this process. It keeps nothing: what nobody listened to is gone. */
export function createFileNews(): FileNewsFeed {
  const listening = new Map<InstanceId, Set<FileNewsListener>>()
  return {
    tell({ instance, change }) {
      each(listening.get(instance) ?? [], listener => listener.changed(change))
    },
    subscribe(instance, listener) {
      const held = listening.get(instance) ?? new Set<FileNewsListener>()
      const own = { ...listener }
      held.add(own)
      listening.set(instance, held)
      return () => {
        held.delete(own)
        if (held.size === 0 && listening.get(instance) === held) listening.delete(instance)
      }
    },
    close() {
      const left = [...listening.values()].flatMap(held => [...held])
      listening.clear()
      each(left, listener => listener.closed())
    },
  }
}
