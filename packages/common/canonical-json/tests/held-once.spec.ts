import { expect, it } from 'vitest'
import { HeldOnce } from '../src/held-once.ts'
import { collectGarbage } from './garbage.ts'

it('gives the first object of a content to everyone who names it, and another content its own', () => {
  const held = new HeldOnce()
  const [first, second, other] = [{ a: 1 }, { a: 1 }, { b: 1 }]
  expect(held.once('a', first)).toBe(first)
  expect(held.once('a', second)).toBe(first)
  expect(held.once('b', other)).toBe(other)
  expect([first, second, other].map(each => held.has(each))).toEqual([true, false, true])
  expect(held.size).toBe(2)
})

it('forgets a content nobody holds, and takes it anew', async () => {
  const held = new HeldOnce()
  const kept = held.once('kept', { a: 1 })
  held.once('dropped', { b: 1 })
  for (let round = 0; round < 40 && held.size > 1; round += 1) {
    await collectGarbage()
    await new Promise(done => setTimeout(done, 5))
  }
  expect(held.size).toBe(1)
  expect(held.once('kept', { a: 1 })).toBe(kept)
  const again = { b: 1 }
  expect(held.once('dropped', again)).toBe(again)
})
