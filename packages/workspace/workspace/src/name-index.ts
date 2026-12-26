import { workspaceEquals, type Access, type WorkspaceId } from '@omne-harness/legal-identity'
import { unlessAborted } from '@omne-harness/time-source'
import {
  relativePath,
  type FileAt,
  type FilesAnswer,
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
  NotRead,
  type Held,
} from './name-reading.ts'
import { createForecast } from './name-forecast.ts'
import { createNameHolding } from './name-holding.ts'
import { createNameSearching } from './name-searching.ts'
import type { NameTree } from './name-tree.ts'

const OPENINGS_KNOWN = 16
const KNOWN_FOR_MS = 30_000
const UNASKED_FOR_MS = 10_000
const TRIED_AGAIN_MS = 10 * 60_000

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
  const { drop, makeRoom, open, soil, walkInstead, ...holding } = createNameHolding(deps)

  const isAskedFor = (index: Held): boolean =>
    index.waiting > 0 || deps.now() - index.askedMs < UNASKED_FOR_MS

  /** After every page. What nobody asks for any more is let go of; what will never find room is not read to its end. */
  async function goesOn(index: Held, tree: NameTree): Promise<void> {
    if (!isAskedFor(index)) return drop(index)
    makeRoom(index, tree)
    if (!index.isWalked && (await outgrows(index, tree))) walkInstead(index, true)
  }

  const { lookAt, readAll, lookOver, walkOn } = createNameReading({ ...deps, goesOn, makeRoom })
  const outgrows = createForecast(deps)
  const search = createNameSearching({ walkOn })

  function begin(index: Held, opening: string): void {
    const at = index.openings.indexOf(opening)
    if (at < 0) index.isStale ||= index.isRead
    else index.openings.splice(at, 1)
    index.openings.push(opening)
    if (index.openings.length > OPENINGS_KNOWN) index.openings.shift()
    const { tooLargeAtMs } = index
    if (at < 0 && (tooLargeAtMs === null || deps.now() - tooLargeAtMs > TRIED_AGAIN_MS))
      index.isWalked = false
  }

  function work(index: Held): void {
    if (index.working !== null || !hasWork(index)) return
    index.working = (index.isRead ? lookOver(index) : readAll(index))
      .catch((error: unknown) => {
        index.failure = error
      })
      .finally(() => {
        index.working = null
        if (index.failure !== null && index.waiting === 0) drop(index)
      })
  }

  async function worked(index: Held, signal: AbortSignal): Promise<void> {
    index.waiting += 1
    try {
      for (work(index); index.working !== null && !signal.aborted; work(index))
        await unlessAborted(index.working, signal)
    } finally {
      index.waiting -= 1
      index.askedMs = deps.now()
    }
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
      const index = holding.at(key) ?? open(key, at, start, root)
      index.root = root
      holding.searched(index)
      try {
        begin(index, asked.opening)
        await worked(index, signal)
        if (index.failure !== null) throw index.failure
        return { kind: 'read', value: await search(index, asked, signal) }
      } catch (error) {
        drop(index)
        return failed(error)
      }
    },
    async known(access, at, names, except = []) {
      const place = await placed(access, at)
      if (place.kind !== 'placed') return place
      const index = holding.at(place.key)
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
          const index = holding.at(place.key)
          if (thing === null) {
            if (index !== undefined) soil(index, [path])
          } else if (thing.isBarred !== true) there.add(path)
        })
      } catch (error) {
        return failed(error)
      }
      return { kind: 'read', value: there }
    },
    forget(gone) {
      for (const index of holding.all())
        if (
          'instance' in gone
            ? index.instance === gone.instance
            : workspaceEquals(index.workspace, gone.workspace)
        )
          drop(index)
    },
    heldBytes: holding.bytes,
    close() {
      for (const index of holding.all()) drop(index)
    },
  }
}
