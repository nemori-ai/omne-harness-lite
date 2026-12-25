import { expect, it } from 'vitest'
import type { HeldDirectory, HeldSystem } from '../../src/content-swap/held-directory.ts'
import { createNameGuard } from '../../src/content-swap/name-guard.ts'
import { sideNames } from '../../src/content-swap/side-names.ts'

const parent = { fold: (name: string) => name } as unknown as HeldDirectory
const clearing = {
  clear: async () => ({ uncleared: undefined, leftover: [] }),
  tell: () => undefined,
}
const guardOf = (takeTurns: HeldSystem['takeTurns'], waitMs = 1_000) =>
  createNameGuard({ system: { takeTurns } as HeldSystem, clearing, waitMs })

it('answers when a turn is over, though the disk gives no answer', async () => {
  let isReleased = false
  const guard = guardOf(async () => ({
    release: () => void (isReleased = true),
    over: Promise.resolve(),
  }))
  await expect(
    guard.alone([{ parent, name: 'a' }], () => new Promise(() => undefined)),
  ).rejects.toThrow()
  expect(isReleased).toBe(true)
})

it('waits for all the names left in one directory no longer than for one', async () => {
  const waited: number[] = []
  const guard = guardOf(async (_, waitMs) => {
    waited.push(waitMs)
    await new Promise(resolve => setTimeout(resolve, Math.min(waitMs, 60)))
    return undefined
  }, 100)
  const names = ['a', 'b', 'c', 'd', 'e'].map(name => sideNames(name).held)
  await guard.settleAll(parent, names)
  expect(waited.length).toBeLessThan(5)
  expect(waited.slice(1).reduce((sum, ms) => sum + ms, 0)).toBeLessThan(60)
})
