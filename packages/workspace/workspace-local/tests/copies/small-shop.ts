import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { InstanceId } from '@omne-harness/workspace-contract'
import type { Instant } from './disk.ts'
import { linesOf } from './lines.ts'
import { CART, filesOf, world, type Files } from './world.ts'

export const withLine = (number: number, text: string, of = CART) =>
  of
    .split('\n')
    .map((line, index) => (index + 1 === number ? text : line))
    .join('\n')
export const DONE: Files = {
  'src/cart.ts': withLine(2, 'fee'),
  'src/gone.ts': null,
  'src/fee/new.ts': 'new\n',
}
export const WHOLE = {
  'src/cart.ts': withLine(2, 'fee'),
  'src/price.ts': 'price\n',
  'src/fee/new.ts': 'new\n',
}

/** A plain directory, one line with a copy of it, and what the line does there: one file changed, one removed, one new. */
export async function smallShop(...over: Parameters<typeof world>) {
  const here = await world(...over)
  const lines = linesOf(here)
  const { root, at } = await here.plain('shop', {
    'src/cart.ts': CART,
    'src/gone.ts': 'gone\n',
    'src/price.ts': 'price\n',
  })
  const fee: Readonly<{ copy: InstanceId; directory: string }> = await here.copyOf('fee', at)
  const landings = async () => {
    const read = await here.store.landings(at.instance, null, 50)
    if (read.kind !== 'read') throw new Error(read.kind)
    return read.value.toReversed()
  }
  return {
    here,
    lines,
    root,
    at,
    fee,
    landings,

    /** What the records say of the source: whoever takes every round back has it as it was. */
    async takenBack(): Promise<Readonly<Record<string, string>>> {
      const checkpoints = here.copies.checkpointsOf((await here.recordOf(fee.copy)).workspace)
      const recorded = await checkpoints.record({ directory: root, as: 'plain', line: 'test' })
      if (recorded.kind !== 'recorded') throw new Error(JSON.stringify(recorded))
      let now = recorded.checkpoint
      for (const { rounds } of (await landings()).toReversed())
        for (const { before, after } of rounds.toReversed()) {
          const sides = { base: after, left: now, right: before, line: 'test' }
          const merge = await checkpoints.merge(sides)
          if (merge.kind !== 'merged') throw new Error(JSON.stringify(merge))
          now = merge.checkpoint
        }
      const directory = join(here.base, 'copies', `back-${Math.random()}`, 'shop')
      await checkpoints.lay({ checkpoint: now, directory, of: null })
      return filesOf(directory)
    },

    /** A person writes there once, after the system looked and before it writes. */
    inInstantOf(path: string, text: string): () => boolean {
      let isDone = false
      here.disk.hooks.between = async (instant: Instant) => {
        if (isDone || instant.path !== path) return
        isDone = true
        await writeFile(instant.file, text)
      }
      return () => isDone
    },
  }
}
export type SmallShop = Awaited<ReturnType<typeof smallShop>>
