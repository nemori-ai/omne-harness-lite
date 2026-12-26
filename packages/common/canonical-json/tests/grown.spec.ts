import { describe, expect, it } from 'vitest'
import { overGrowing } from '../src/record.ts'

type Item = Readonly<{ n: number }>
const items = (count: number): readonly Item[] => Array.from({ length: count }, (_, n) => ({ n }))

function counting() {
  const added: number[] = []
  const total = overGrowing<Item, { sum: number }>(
    () => ({ sum: 0 }),
    (so, item, at) => {
      if (item.n < 0) throw new RangeError('not a count')
      added.push(at)
      so.sum += item.n
    },
  )
  return { added, sum: (list: readonly Item[]) => total(list).sum }
}

describe('what a list that only grows comes to', () => {
  it('reads only the entries that came since, in the same array or in a copy of it', () => {
    const { added, sum } = counting()
    const [a, b, c, d] = items(4) as [Item, Item, Item, Item]
    const list = [a, b]
    expect(sum(list)).toBe(1)
    list.push(c)
    expect(sum(list)).toBe(3)
    expect(sum([a, b, c, d])).toBe(6)
    expect(sum([a, b, c, d])).toBe(6)
    expect(added).toEqual([0, 1, 2, 3])
  })

  it('reads anew a list that parts from the one it read, wherever it parts', () => {
    const { sum } = counting()
    const [a, b, c] = items(3) as [Item, Item, Item]
    const other = { n: 10 }
    expect(sum([a, b, c])).toBe(3)
    expect(sum([a, other, c])).toBe(12)
    expect(sum([a, b])).toBe(1)
    expect(sum([])).toBe(0)
    expect(sum([other])).toBe(10)
    const list = [a, b, c]
    expect(sum(list)).toBe(3)
    list.pop()
    expect(sum(list)).toBe(1)
  })

  it('keeps nothing of a reading that failed', () => {
    const { sum } = counting()
    const [a, b] = items(2) as [Item, Item]
    expect(sum([a, b])).toBe(1)
    expect(() => sum([a, b, { n: 9 }, { n: -1 }])).toThrow(RangeError)
    expect(sum([a, b, { n: 5 }])).toBe(6)
  })

  it('agrees with a reading from the start for any growth, cut and fork', () => {
    const { sum } = counting()
    const pool = items(40)
    let seed = 7
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    let list: Item[] = [pool[0]!]
    for (let step = 0; step < 2000; step += 1) {
      const move = random(10)
      if (move === 0) list = list.slice(0, 1 + random(list.length))
      else if (move === 1)
        list = list.map((item, at) => (at === random(9) ? pool[random(40)]! : item))
      else if (move < 6) list.push(pool[random(40)]!)
      else list = [...list, pool[random(40)]!]
      expect(sum(list)).toBe(list.reduce((all, item) => all + item.n, 0))
    }
  })
})
