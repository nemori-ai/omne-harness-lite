import { expect, it } from 'vitest'
import { oneBehind } from '../src/copies/one-behind.ts'

it('many who ask at once are answered by two looks, none older than the question', async () => {
  const ends: (() => void)[] = []
  let looks = 0
  const ask = oneBehind<number>()
  const look = () => {
    const nth = (looks += 1)
    return new Promise<number>(done => ends.push(() => done(nth)))
  }
  const first = ask('fee', look)
  const later = Array.from({ length: 20 }, () => ask('fee', look))
  const other = ask('tax', look)
  expect(looks).toBe(2)
  ends[0]!()
  expect(await first).toBe(1)
  await expect.poll(() => looks).toBe(3)
  const latest = ask('fee', look)
  ends[2]!()
  expect(new Set(await Promise.all(later))).toEqual(new Set([3]))
  await expect.poll(() => looks).toBe(4)
  ends[3]!()
  ends[1]!()
  expect([await latest, await other]).toEqual([4, 2])
})

it('a look that failed is not the answer to a later question', async () => {
  const ask = oneBehind<string>()
  const failing = ask('fee', () => Promise.reject(new Error('away')))
  const after = ask('fee', async () => 'there')
  await expect(failing).rejects.toThrow('away')
  expect(await after).toBe('there')
})
