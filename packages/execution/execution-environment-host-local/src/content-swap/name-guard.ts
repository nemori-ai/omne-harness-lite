import type { FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileSetAsideAt } from '@omne-harness/execution-environment-contract'
import { errorCode, tokenOf, type CloseHandle, type FileStats } from '../host-paths.ts'
import { contentOf } from './file-content.ts'
import { readFlags, type HeldDirectory, type HeldSystem, type Place } from './held-directory.ts'
import type { KeptFiles } from './kept-files.ts'
import { sideNames, sidesFrom, type SideNames } from './side-names.ts'

export type Uncleared = 'setAsideFull' | 'unavailable'

export type LeftoverSetAside = Readonly<{ kind: 'leftoverSetAside'; path: string; kept: string }>

/** `leftover` is of what was at the names; what never got there is set aside too, and is no news to who writes. */
export type Cleared = Readonly<{
  uncleared: Uncleared | undefined
  leftover: readonly FileSetAsideAt[]
}>

export type NameGuard = Readonly<{
  /** Runs `work` while no other change of these names is made on this machine, in any process, and what a
   *  stopped change left beside them has been cleared. Undefined: they were not free in time. */
  alone<T>(places: readonly Place[], work: (cleared: Cleared) => Promise<T>): Promise<T | undefined>
  /** Clears what is left beside a name, when there is anything. What cannot be cleared stays. */
  settle(place: Place): Promise<void>
  /** The same for every name of a directory; false when there was nothing to clear. */
  settleAll(directory: HeldDirectory, names: readonly string[]): Promise<boolean>
}>

export async function openedAt({ parent, name }: Place): Promise<FileHandle | undefined> {
  try {
    return await parent.open(name, readFlags)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

export async function statAt({ parent, name }: Place): Promise<FileStats | undefined> {
  try {
    return await parent.look(name)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}

export async function pathAt({ parent, name }: Place): Promise<string> {
  const at = await parent.whereabouts()
  if (at === undefined) throw new Error('the system does not say where the directory is')
  return join(at.path, name)
}

const isSame = (left: FileStats, right: FileStats) => tokenOf(left).token === tokenOf(right).token

export function createNameGuard(
  options: Readonly<{
    system: HeldSystem
    kept: KeptFiles | undefined
    waitMs: number
    close: CloseHandle
    diagnose?: ((diagnostic: LeftoverSetAside) => void) | undefined
  }>,
): NameGuard {
  const { system, kept, waitMs, close, diagnose } = options

  function tell({ path, kept: { id } }: FileSetAsideAt): void {
    try {
      diagnose?.({ kind: 'leftoverSetAside', path, kept: id })
    } catch {}
  }

  async function isStillThere(side: FileHandle, place: Place): Promise<boolean> {
    const target = await openedAt(place)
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
  ): Promise<Uncleared | FileSetAsideAt | undefined> {
    let aside: FileSetAsideAt | undefined
    const side = await openedAt({ parent: place.parent, name: sideName })
    if (side === undefined) return undefined
    try {
      if (!(await side.stat({ bigint: true })).isFile()) return 'unavailable'
      if (!(await isStillThere(side, place))) {
        if (kept !== undefined) {
          if (!(await kept.hasRoom())) return 'setAsideFull'
          const path = await pathAt(place)
          const found = await kept.keepAll(side, { path })
          if (found.kept !== undefined) aside = { path, kept: found.kept }
        } else if (isHeld) return 'unavailable'
      }
      await place.parent.remove(sideName)
      if (aside !== undefined) tell(aside)
      return aside
    } finally {
      await close(side)
    }
  }

  async function clearBoth(parent: HeldDirectory, sides: SideNames): Promise<Cleared> {
    const place = { parent, name: sides.name }
    const leftover: FileSetAsideAt[] = []
    for (const side of [sides.held, sides.staged]) {
      const isHeld = side === sides.held
      const cleared = await clear(place, side, isHeld).catch(() => 'unavailable' as const)
      if (typeof cleared === 'string') return { uncleared: cleared, leftover }
      if (cleared !== undefined && isHeld) leftover.push(cleared)
    }
    return { uncleared: undefined, leftover }
  }

  async function held<T>(
    places: readonly Readonly<{ parent: HeldDirectory; sides: SideNames }>[],
    work: (cleared: Cleared) => Promise<T>,
  ): Promise<T | undefined> {
    const keys: string[] = []
    for (const { parent, sides } of places)
      keys.push(`${tokenOf(await parent.stat()).token}/${sides.tag}`)
    const hold = await system.takeTurns(keys, waitMs)
    if (hold === undefined) return undefined
    try {
      const each: Cleared[] = []
      for (const { parent, sides } of places) each.push(await clearBoth(parent, sides))
      return await work({
        uncleared: each.find(({ uncleared }) => uncleared !== undefined)?.uncleared,
        leftover: each.flatMap(({ leftover }) => leftover),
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
        const left = await openedAt({ parent, name: side }).catch(() => undefined)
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
