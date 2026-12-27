import { expect, it } from 'vitest'
import { isWithin } from '../src/model/changed-ranges.ts'

const SIDE = { from: 'fromB', to: 'toB' } as const
const range = (fromB: number, toB: number) => ({ fromB, toB })

it('a place is in a range from its start up to its end, which is no longer in it', () => {
  const ranges = [range(2, 4), range(4, 4), range(7, 9)]
  const within = Array.from({ length: 11 }, (_, place) => place).filter(place =>
    isWithin(ranges, SIDE, place),
  )
  expect(within).toEqual([2, 3, 7, 8])
  expect(isWithin([], SIDE, 0)).toBe(false)
})

it('of a hundred thousand ranges it looks at a few', () => {
  let looked = 0
  const ranges = Array.from({ length: 100_000 }, (_, at) => ({
    get fromB() {
      looked += 1
      return at * 10
    },
    toB: at * 10 + 5,
  }))
  expect([isWithin(ranges, SIDE, 777_772), isWithin(ranges, SIDE, 777_776)]).toEqual([true, false])
  expect(looked).toBeLessThan(40)
})
