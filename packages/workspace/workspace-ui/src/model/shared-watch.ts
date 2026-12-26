import type { Move } from './change-names.ts'
import {
  watchFiles,
  type FileWatchClient,
  type FileWatchListener,
  type WatchedInstance,
} from './file-watch.ts'

/** Starts to watch the files of an instance; returns how to stop. */
export type WatchInstance = (at: WatchedInstance, listener: FileWatchListener) => () => void

type Given = Readonly<{
  client: FileWatchClient
  watch: typeof watchFiles
  /** Hears of a move once, however many look at the files. */
  moved: (at: WatchedInstance, move: Move) => void
}>

type Held = Readonly<{
  listeners: Set<FileWatchListener>
  behind: () => string | null
  stop: () => void
}>

function open({ client, watch, moved }: Given, at: WatchedInstance): Held {
  const listeners = new Set<FileWatchListener>()
  let behind: string | null = null
  const stop = watch(client, at, {
    heard: change => {
      for (const each of listeners) each.heard(change)
      for (const move of change?.moved ?? []) moved(at, move)
    },
    behind: now => {
      behind = now
      for (const each of listeners) each.behind(now)
    },
  })
  return { listeners, behind: () => behind, stop }
}

/** One observation of an instance for however many look at its files. */
export function sharedFileWatch(
  client: FileWatchClient,
  watch = watchFiles,
  moved: Given['moved'] = () => undefined,
): WatchInstance {
  const observing = { client, watch, moved }
  const held = new Map<string, Held>()
  return (at, given) => {
    const key = JSON.stringify([at.tenant, at.workspace, at.instance])
    const listener = { ...given }
    const mine = held.get(key) ?? open(observing, at)
    held.set(key, mine)
    mine.listeners.add(listener)
    listener.behind(mine.behind())
    return () => {
      if (!mine.listeners.delete(listener) || mine.listeners.size > 0) return
      held.delete(key)
      mine.stop()
    }
  }
}
