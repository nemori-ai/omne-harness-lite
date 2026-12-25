import type { HeldDirectory, HeldSystem, Place } from './held-directory.ts'
import { statAt } from './places.ts'
import type { Beside, Cleared, SideClearing } from './side-clearing.ts'
import { sideNames, sidesFrom, type SideNames } from './side-names.ts'

export type NameGuard = Readonly<{
  /** Runs `work` while no other change of these names is made on this machine, in any process, and what a
   *  stopped change left beside them has been cleared. Undefined: they were not free in time. */
  alone<T>(places: readonly Place[], work: (cleared: Cleared) => Promise<T>): Promise<T | undefined>
  /** Clears what is left beside a name, when there is anything. What cannot be cleared stays. */
  settle(place: Place): Promise<void>
  /** The same for every name of a directory; false when there was nothing to clear. */
  settleAll(directory: HeldDirectory, names: readonly string[]): Promise<boolean>
}>

export function createNameGuard(
  options: Readonly<{
    system: HeldSystem
    clearing: SideClearing
    waitMs: number
  }>,
): NameGuard {
  const { system, clearing, waitMs } = options

  async function held<T>(
    places: readonly Beside[],
    work: (cleared: Cleared) => Promise<T>,
  ): Promise<T | undefined> {
    const hold = await system.takeTurns(
      places.map(({ parent, sides: { tag } }) => ({ parent, tag })),
      waitMs,
    )
    if (hold === undefined) return undefined
    try {
      const each: Cleared[] = []
      for (const beside of places) each.push(await clearing.clear(beside))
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
        places.map(({ parent, name }) => ({ parent, sides: sideNames(name, parent.fold) })),
        work,
      ),
    async settle({ parent, name }) {
      const sides = sideNames(name, parent.fold)
      for (const side of [sides.held, sides.staged]) {
        if ((await statAt({ parent, name: side }).catch(() => undefined)) === undefined) continue
        await held([{ parent, sides }], nothing).catch(() => undefined)
        return
      }
    },
    async settleAll(directory, names) {
      const left = new Map<string, SideNames>()
      for (const name of names) {
        const sides = sidesFrom(name, names, directory.fold)
        if (sides !== undefined) left.set(sides.tag, sides)
      }
      for (const sides of left.values())
        await held([{ parent: directory, sides }], nothing).catch(() => undefined)
      return left.size > 0
    },
  }
}
