import { createHash } from 'node:crypto'
import type { Turn, Turns } from '../content-swap/held-directory.ts'
import { startChangeHelper, type ChangeHelper } from './change-helper.ts'
import { deadline } from './deadline.ts'
import { heldAs } from './held-as.ts'
import { createQueue } from './queue.ts'

const names = createQueue(1)

/** The byte of the lock file that stands for a name. */
const byteOf = (key: string) =>
  (createHash('sha256').update(key).digest().readBigUInt64BE() >> 2n).toString()

/** Every process that takes a turn holds it by its helper, and the system lets go of it however that ends. */
export async function takeTurns(
  turns: readonly Turn[],
  waitMs: number,
): Promise<Turns | undefined> {
  const left = deadline(waitMs)
  const parents = [...new Set(turns.map(({ parent }) => heldAs(parent)))]
  const bytes = [...new Set(turns.map(({ parent, tag }) => byteOf(`${heldAs(parent).id}/${tag}`)))]
  const undone: (() => void)[] = []
  const release = () => {
    for (const undo of undone.splice(0).reverse()) undo()
  }
  const leftMs = () => String(Math.max(1, Math.ceil(left())))

  async function under(): Promise<ChangeHelper | undefined> {
    const [first, ...others] = parents.map(parent => parent.helper)
    if (first !== undefined && others.every(other => other === first)) {
      await first.call('turns', leftMs(), ...bytes)
      undone.push(() => void first.call('leave', ...bytes).catch(() => undefined))
      return first
    }
    const helper = await startChangeHelper(left())
    if (helper === undefined) return undefined
    undone.push(helper.end)
    await helper.call('turns', leftMs(), ...bytes)
    return helper
  }

  try {
    const leave = await names.enter(bytes, left())
    if (leave !== undefined) undone.push(leave)
    const helper = leave && (await under())
    if (helper === undefined) {
      release()
      return undefined
    }
    for (const parent of parents) {
      const before = parent.helper
      parent.helper = helper
      undone.push(() => (parent.helper = before))
    }
    return { release }
  } catch {
    release()
    return undefined
  }
}
