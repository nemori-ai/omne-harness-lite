import { workspaceEquals, type Access, type WorkspaceId } from '@omne-harness/legal-identity'
import { unlessAborted } from '@omne-harness/time-source'
import {
  relativePath,
  type FileNewsListener,
  type FileAt,
  type FilesAnswer,
  type InstanceAt,
  type InstanceId,
  type RelativePath,
  type WorkspaceContents,
  type WorkspaceFileNews,
  type WorkspaceInstances,
  type WorkspaceNames,
} from '@omne-harness/workspace-contract'
import { unavailable } from './gate.ts'
import { INSTANCE_REPLACED, rootOf, type Root } from './instance-place.ts'
import {
  createNameReading,
  hasWork,
  inBatches,
  isWhole,
  newHeld,
  NotRead,
  type Held,
} from './name-reading.ts'
import { createNameSearching } from './name-searching.ts'
import { NameTree, parentOf } from './name-tree.ts'

const OPENINGS_KNOWN = 16
const KNOWN_FOR_MS = 30_000

export type NameIndexDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  contents: Pick<WorkspaceContents, 'find' | 'list' | 'stat'>
  news: Pick<WorkspaceFileNews, 'subscribe'>
  now: () => number
  mostBytes: number
}>

export type NameIndex<P> = WorkspaceNames<P> &
  Readonly<{
    forget(gone: Readonly<{ instance: InstanceId }> | Readonly<{ workspace: WorkspaceId }>): void
    heldBytes(): number
    close(): void
  }>

/** The names of the files of instances, held in this process: read at the first search of a root, looked over once at each opening of a list and where news tells of a change; let go of when others need the room, when the instance is no more, and at the end. */
export function createNameIndex<P>(deps: NameIndexDependencies<P>): NameIndex<P> {
  const held = new Map<string, Held>()

  const drop = (key: string, index: Held): void => {
    index.isDropped = true
    index.unsubscribe()
    if (held.get(key) === index) held.delete(key)
  }
  const heldBytes = (): number => [...held.values()].reduce((sum, { tree }) => sum + tree.bytes, 0)

  /** Those searched together, or being read, do not put each other out: the one that finds no room is walked. */
  const isInUse = (other: Held, index: Held): boolean =>
    other === index || other.working !== null || other.openings.at(-1) === index.openings.at(-1)

  function makeRoom(index: Held, tree: NameTree): void {
    const isOver = () => heldBytes() + (tree === index.tree ? 0 : tree.bytes) > deps.mostBytes
    for (const [key, other] of held) {
      if (!isOver()) return
      if (!isInUse(other, index)) drop(key, other)
    }
    if (isOver() && tree !== index.tree) {
      index.tree = tree
      index.isRead = false
    }
    if (!isOver()) return
    index.isWalked = true
    index.isTooLarge = tree.bytes > deps.mostBytes
    index.tree = new NameTree(index.start)
  }

  const { lookAt, readAll, lookOver, walkOn } = createNameReading({ ...deps, makeRoom })
  const search = createNameSearching({ walkOn })

  function listenerOf(key: string, index: Held): FileNewsListener {
    return {
      changed(change) {
        if (change === null) index.isStale = true
        else for (const path of change.files) index.dirty.add(parentOf(path))
      },
      closed: () => drop(key, index),
    }
  }

  function open(key: string, at: InstanceAt, start: RelativePath, root: Root): Held {
    const index = newHeld(at, start, root)
    index.unsubscribe = deps.news.subscribe(at.instance, listenerOf(key, index))
    return index
  }

  function begin(index: Held, opening: string): void {
    const at = index.openings.indexOf(opening)
    if (at < 0) index.isStale ||= index.isRead
    else index.openings.splice(at, 1)
    index.openings.push(opening)
    if (index.openings.length > OPENINGS_KNOWN) index.openings.shift()
    if (at < 0 && index.isWalked && !index.isTooLarge) index.isWalked = false
  }

  function work(index: Held): void {
    if (index.working !== null || !hasWork(index)) return
    index.working = (index.isRead ? lookOver(index) : readAll(index))
      .catch((error: unknown) => {
        index.failure = error
      })
      .finally(() => {
        index.working = null
      })
  }

  type Placed = Readonly<{ kind: 'placed'; key: string; start: RelativePath; root: Root }>

  async function placed(access: Access<P>, at: FileAt): Promise<Placed | FilesAnswer<never>> {
    const start = relativePath(at.path)
    if (start === null) return { kind: 'refused', reason: 'bad-path' }
    const place = await rootOf(deps.instances, access, at)
    if (place.kind !== 'root') return place
    const { root, rootIdentity } = place.root
    const key = JSON.stringify([at.instance, root, rootIdentity, start])
    return { kind: 'placed', key, start, root: place.root }
  }

  function failed(error: unknown): FilesAnswer<never> {
    if (!(error instanceof NotRead)) return unavailable('contents')
    return error.answer.kind === 'replaced' ? INSTANCE_REPLACED : error.answer
  }

  return {
    async find(access, at, asked, signal) {
      const place = await placed(access, at)
      if (place.kind !== 'placed') return place
      const { key, start, root } = place
      const index = held.get(key) ?? open(key, at, start, root)
      index.root = root
      held.delete(key)
      held.set(key, index)
      try {
        begin(index, asked.opening)
        for (work(index); index.working !== null && !signal.aborted; work(index))
          await unlessAborted(index.working, signal)
        if (index.failure !== null) throw index.failure
        return { kind: 'read', value: await search(index, asked, signal) }
      } catch (error) {
        drop(key, index)
        return failed(error)
      }
    },
    async known(access, at, names, except = []) {
      const place = await placed(access, at)
      if (place.kind !== 'placed') return place
      const index = held.get(place.key)
      const isKnown =
        index !== undefined && isWhole(index) && deps.now() - index.lookedOverMs < KNOWN_FOR_MS
      return { kind: 'read', value: isKnown ? index.tree.holding(names, except) : null }
    },
    async readable(access, at, paths) {
      const place = await placed(access, at)
      if (place.kind !== 'placed') return place
      const there = new Set<RelativePath>()
      try {
        await inBatches(paths, async path => {
          const thing = await lookAt(place, path)
          if (thing === null) held.get(place.key)?.dirty.add(parentOf(path))
          else if (thing.isBarred !== true) there.add(path)
        })
      } catch (error) {
        return failed(error)
      }
      return { kind: 'read', value: there }
    },
    forget(gone) {
      for (const [key, index] of held)
        if (
          'instance' in gone
            ? index.instance === gone.instance
            : workspaceEquals(index.workspace, gone.workspace)
        )
          drop(key, index)
    },
    heldBytes,
    close() {
      for (const [key, index] of held) drop(key, index)
    },
  }
}
