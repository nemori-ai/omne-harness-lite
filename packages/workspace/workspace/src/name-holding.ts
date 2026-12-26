import type {
  FileNewsListener,
  InstanceAt,
  RelativePath,
  WorkspaceFileNews,
} from '@omne-harness/workspace-contract'
import type { Root } from './instance-place.ts'
import { newHeld, type Held } from './name-reading.ts'
import { NameTree, parentOf } from './name-tree.ts'

const CHANGES_KEPT = 1_000

export type NameHoldingDependencies = Readonly<{
  news: Pick<WorkspaceFileNews, 'subscribe'>
  now: () => number
  mostBytes: number
}>

/** What is held of which root, in the order they were searched, and what gives way when there is no more room. */
export function createNameHolding(deps: NameHoldingDependencies) {
  const held = new Map<string, Held>()

  const drop = (index: Held): void => {
    const { key } = index
    index.isDropped = true
    index.unsubscribe()
    if (held.get(key) === index) held.delete(key)
  }
  const bytes = (): number => [...held.values()].reduce((sum, { tree }) => sum + tree.bytes, 0)

  /** Those searched together, or being read, do not put each other out: the one that finds no room is walked. */
  const isInUse = (other: Held, index: Held): boolean =>
    other === index || other.working !== null || other.openings.at(-1) === index.openings.at(-1)

  function makeRoom(index: Held, tree: NameTree): void {
    const isOver = () => bytes() + (tree === index.tree ? 0 : tree.bytes) > deps.mostBytes
    for (const other of held.values()) {
      if (!isOver()) return
      if (!isInUse(other, index)) drop(other)
    }
    if (isOver() && tree !== index.tree) {
      index.tree = tree
      index.isRead = false
    }
    if (!isOver()) return
    walkInstead(index, tree.bytes > deps.mostBytes)
  }

  function walkInstead(index: Held, isTooLarge: boolean): void {
    index.isWalked = true
    index.tooLargeAtMs = isTooLarge ? deps.now() : null
    index.tree = new NameTree(index.start)
    index.isRead = false
    index.dirty.clear()
  }

  function soil(index: Held, paths: readonly RelativePath[]): void {
    if (index.isWalked) return
    if (index.dirty.size + paths.length > CHANGES_KEPT) {
      index.dirty.clear()
      index.isStale = true
    } else for (const path of paths) index.dirty.add(parentOf(path))
  }

  function listenerOf(index: Held): FileNewsListener {
    return {
      changed(change) {
        if (change === null) index.isStale = true
        else soil(index, change.files)
      },
      closed: () => drop(index),
    }
  }

  function open(key: string, at: InstanceAt, start: RelativePath, root: Root): Held {
    const index = newHeld(key, at, start, root)
    index.unsubscribe = deps.news.subscribe(at.instance, listenerOf(index))
    return index
  }

  return {
    at: (key: string): Held | undefined => held.get(key),
    all: (): readonly Held[] => [...held.values()],
    searched(index: Held): void {
      held.delete(index.key)
      held.set(index.key, index)
    },
    drop,
    makeRoom,
    walkInstead,
    soil,
    open,
    bytes,
  }
}
