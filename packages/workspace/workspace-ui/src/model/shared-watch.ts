import {
  watchFiles,
  type FileWatchClient,
  type FileWatchListener,
  type WatchedInstance,
} from './file-watch.ts'

/** Starts to watch the files of an instance; returns how to stop. */
export type WatchInstance = (at: WatchedInstance, listener: FileWatchListener) => () => void

type Held = Readonly<{
  listeners: Set<FileWatchListener>
  behind: () => string | null
  stop: () => void
}>

function open(client: FileWatchClient, at: WatchedInstance, watch: typeof watchFiles): Held {
  const listeners = new Set<FileWatchListener>()
  let behind: string | null = null
  const stop = watch(client, at, {
    heard: change => {
      for (const each of listeners) each.heard(change)
    },
    behind: now => {
      behind = now
      for (const each of listeners) each.behind(now)
    },
  })
  return { listeners, behind: () => behind, stop }
}

/** One observation of an instance for however many look at its files. */
export function sharedFileWatch(client: FileWatchClient, watch = watchFiles): WatchInstance {
  const held = new Map<string, Held>()
  return (at, given) => {
    const key = JSON.stringify([at.tenant, at.workspace, at.instance])
    const listener = { ...given }
    const mine = held.get(key) ?? open(client, at, watch)
    held.set(key, mine)
    mine.listeners.add(listener)
    const why = mine.behind()
    if (why !== null) listener.behind(why)
    return () => {
      if (!mine.listeners.delete(listener) || mine.listeners.size > 0) return
      held.delete(key)
      mine.stop()
    }
  }
}
