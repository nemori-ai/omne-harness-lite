import { constants } from 'node:fs'
import { lstat, open, readlink, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileKeptRef } from '@omne-harness/execution-environment-contract'
import {
  errorCode,
  fdDir,
  fdPath,
  tokenOf,
  type CloseHandle,
  type FileStats,
} from '../host-paths.ts'
import { contentOf } from './file-content.ts'
import type { KeptFiles } from './kept-files.ts'
import { holdAll } from './name-lock.ts'
import { sideNames, sidesFrom, type SideNames } from './side-names.ts'

/** One name in one open directory: the same place whichever path led to it. */
export type Place = Readonly<{ parent: FileHandle; name: string }>

/** Why something a stopped change left beside a name is still there: it could not be set aside. */
export type Uncleared = 'setAsideFull' | 'unavailable'

export type SetAside = Readonly<{ path: string; kept: FileKeptRef }>

/** What a stopped change left beside the names: what of it was set aside now, and why any is still there. */
export type Leftover = Readonly<{ uncleared: Uncleared | undefined; kept: readonly SetAside[] }>

export type NameGuard = Readonly<{
  /** Runs `work` while no other change of these names is made on this machine, in any process, and what a
   *  stopped change left beside them has been cleared. Undefined: they were not free in time. */
  alone<T>(places: readonly Place[], work: (left: Leftover) => Promise<T>): Promise<T | undefined>
  /** Clears what is left beside a name, when there is anything. What cannot be cleared stays. */
  settle(place: Place): Promise<void>
  /** The same for every name of a directory; false when there was nothing to clear. */
  settleAll(directory: FileHandle, names: readonly string[]): Promise<boolean>
}>

const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

export async function openedAt(parent: FileHandle, name: string): Promise<FileHandle | undefined> {
  try {
    return await open(fdPath(parent, name), readFlags)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

export async function statAt({ parent, name }: Place): Promise<FileStats | undefined> {
  try {
    return await lstat(fdPath(parent, name), { bigint: true })
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

export const pathAt = async ({ parent, name }: Place) => join(await readlink(fdDir(parent)), name)

const isSame = (left: FileStats, right: FileStats) => tokenOf(left).token === tokenOf(right).token

export function createNameGuard(
  options: Readonly<{
    kept: KeptFiles | undefined
    waitMs: number
    close: CloseHandle
    onSetAside(aside: SetAside): void
  }>,
): NameGuard {
  const { kept, waitMs, close, onSetAside } = options

  async function isStillThere(side: FileHandle, place: Place): Promise<boolean> {
    const target = await openedAt(place.parent, place.name)
    if (target === undefined) return false
    try {
      const [left, now] = [await side.stat({ bigint: true }), await target.stat({ bigint: true })]
      if (isSame(left, now)) return true
      if (!now.isFile() || left.size !== now.size) return false
      return (await contentOf(side)).digest === (await contentOf(target)).digest
    } finally {
      await close(target)
    }
  }

  async function clear(
    place: Place,
    sideName: string,
    isHeld: boolean,
  ): Promise<Uncleared | SetAside | undefined> {
    let aside: SetAside | undefined
    const side = await openedAt(place.parent, sideName)
    if (side === undefined) return undefined
    try {
      if (!(await side.stat({ bigint: true })).isFile()) return 'unavailable'
      if (!(await isStillThere(side, place))) {
        if (kept !== undefined) {
          if (!(await kept.hasRoom())) return 'setAsideFull'
          const path = await pathAt(place)
          // The change was answered or is gone: what is written from here on comes after it.
          const found = await kept.keepAll(side, { path })
          if (found.kept !== undefined) aside = { path, kept: found.kept }
        } else if (isHeld) return 'unavailable'
      }
      await unlink(fdPath(place.parent, sideName))
      if (aside !== undefined) onSetAside(aside)
      return aside
    } finally {
      await close(side)
    }
  }

  /** What was held is somebody's content. What was staged was never at the name: with no place to set things
   *  aside it goes, so that it does not stand in the way of every later change. */
  async function clearBoth(parent: FileHandle, sides: SideNames): Promise<Leftover> {
    const place = { parent, name: sides.name }
    const kept: SetAside[] = []
    for (const side of [sides.held, sides.staged]) {
      const cleared = await clear(place, side, side === sides.held).catch(
        () => 'unavailable' as const,
      )
      if (typeof cleared === 'string') return { uncleared: cleared, kept }
      if (cleared !== undefined) kept.push(cleared)
    }
    return { uncleared: undefined, kept }
  }

  async function held<T>(
    places: readonly Readonly<{ parent: FileHandle; sides: SideNames }>[],
    work: (left: Leftover) => Promise<T>,
  ): Promise<T | undefined> {
    const keys: string[] = []
    for (const { parent, sides } of places)
      keys.push(`${tokenOf(await parent.stat({ bigint: true })).token}/${sides.tag}`)
    const hold = await holdAll(keys, waitMs)
    if (hold === undefined) return undefined
    try {
      const cleared: Leftover[] = []
      for (const { parent, sides } of places) cleared.push(await clearBoth(parent, sides))
      return await work({
        uncleared: cleared.find(each => each.uncleared !== undefined)?.uncleared,
        kept: cleared.flatMap(each => each.kept),
      })
    } finally {
      hold.release()
    }
  }

  const nothing = async () => true

  return {
    alone: (places, work) =>
      held(
        places.map(({ parent, name }) => ({ parent, sides: sideNames(name) })),
        work,
      ),
    async settle({ parent, name }) {
      const sides = sideNames(name)
      for (const side of [sides.held, sides.staged]) {
        const left = await openedAt(parent, side).catch(() => undefined)
        if (left === undefined) continue
        await close(left)
        await held([{ parent, sides }], nothing).catch(() => undefined)
        return
      }
    },
    async settleAll(directory, names) {
      const left = new Map<string, SideNames>()
      for (const name of names) {
        const sides = sidesFrom(name, names)
        if (sides !== undefined) left.set(sides.tag, sides)
      }
      for (const sides of left.values())
        await held([{ parent: directory, sides }], nothing).catch(() => undefined)
      return left.size > 0
    },
  }
}
