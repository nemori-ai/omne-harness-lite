import { describe, expect, it } from 'vitest'
import { goesOn, grownBy, overGrowing } from '../src/record.ts'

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

/** An array that counts how many of its entries are looked at. */
function watched(list: readonly Item[]) {
  const looked = { at: 0 }
  const seen = new Proxy([...list], {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) looked.at += 1
      return Reflect.get(target, key, receiver) as unknown
    },
  })
  return { looked, seen: seen as readonly Item[] }
}

describe('lists cut from one that only grows', () => {
  it('are told apart by their line, however long they are, once one reader found the one to go on from the other', () => {
    const list = items(1000)
    const before = watched(list)
    const after = watched([...list, { n: 1 }])
    expect(goesOn(before.seen, 1000, after.seen)).toBe(true)
    before.looked.at = after.looked.at = 0
    for (let reader = 0; reader < 8; reader += 1)
      expect(goesOn(before.seen, 1000 - reader, after.seen)).toBe(true)
    expect(before.looked.at + after.looked.at).toBeLessThanOrEqual(8 * 4)
  })

  it('of two lines found to hold the same entries, are looked at only past those the next time', () => {
    const start = items(1000)
    const [mine, its] = [watched(start), watched(start)]
    for (const { seen } of [mine, its])
      expect(goesOn(seen, 1000, watched([...start, { n: 1 }]).seen)).toBe(true)
    const looked = () => {
      mine.looked.at = its.looked.at = 0
      expect(goesOn(mine.seen, 1000, its.seen)).toBe(true)
      return mine.looked.at + its.looked.at
    }
    expect(looked()).toBeGreaterThanOrEqual(2000)
    expect(looked()).toBeLessThanOrEqual(4)
  })

  it('answers what looking at every entry answers, for any growth, fork and change in place', () => {
    const plain = (before: readonly Item[], through: number, list: readonly Item[]) =>
      through <= list.length && before.slice(0, through).every((item, at) => item === list[at])
    const pool = items(5)
    let seed = 11
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    const lists: Item[][] = [[pool[0]!, pool[1]!]]
    for (let step = 0; step < 4000; step += 1) {
      const of = lists[random(lists.length)]!
      const move = random(8)
      const some = Array.from({ length: random(3) }, () => pool[random(5)]!)
      if (move < 4) lists.push(grownBy(of, some))
      else if (move === 4) lists.push([...of, ...some])
      else if (move === 5) lists.push(of.slice(0, 1 + random(of.length)))
      else if (move === 6) of.push(...some)
      else if (of.length > 1) of.pop()
      if (lists.length > 30) lists.splice(random(20), 5)
      const [before, list] = [lists[random(lists.length)]!, lists[random(lists.length)]!]
      const through = random(before.length + 1)
      if (before !== list) expect(goesOn(before, through, list)).toBe(plain(before, through, list))
    }
  })
})
