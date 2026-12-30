import { describe, expect, it } from 'vitest'
import {
  keptPlaces,
  openPlaces,
  placeName,
  placesOf,
  rememberedPlaces,
  type Placing,
} from '../src/patterns/places.ts'

type Thing = Placing & Readonly<{ id: number }>

/** A repeatable source of numbers under 1: a failure names its seed. */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

function thingsOf(seed: number): Thing[] {
  const next = numbers(seed)
  const places = [null, 'a', 'b', 'c', 'd', 'not known']
  return Array.from({ length: Math.floor(next() * 14) }, (_, id) => ({
    id,
    place: places[Math.floor(next() * places.length)] ?? null,
    waits: next() < 0.2,
    pressing: next() < 0.3,
    at: Math.floor(next() * 6),
  }))
}

const SEEDS = Array.from({ length: 600 }, (_, seed) => seed)
const own = (thing: Thing): Placing => thing
type Grouping = typeof placesOf<Thing>

const everyThingOnce = (group: Grouping): void => {
  for (const seed of SEEDS) {
    const things = thingsOf(seed)
    const blocks = group(things, own)
    const ids = blocks.flatMap(block => block.things.map(({ id }) => id)).sort((a, b) => a - b)
    expect([seed, ids]).toEqual([seed, things.map(({ id }) => id)])
    expect(new Set(blocks.map(({ place }) => place)).size).toBe(blocks.length)
    for (const { place, things: here } of blocks)
      expect(here.every(thing => thing.place === place)).toBe(true)
  }
}

describe('the blocks of a page, one for each place', () => {
  it('holds every thing in exactly one block, for any things', () => {
    everyThingOnce(placesOf)
  })

  it('that check fails for a grouping that drops what says no place', () => {
    const dropping: Grouping = (things, placing) =>
      placesOf(things, placing).filter(({ place }) => place !== null)
    expect(() => everyThingOnce(dropping)).toThrow()
  })

  it('puts what waits first, then what presses, then the rest, each by what moved last; what says no place is last', () => {
    for (const seed of SEEDS) {
      const blocks = placesOf(thingsOf(seed), own)
      const expected = blocks.map(({ place, things }) =>
        place === null ? 3 : things.some(t => t.waits) ? 0 : things.some(t => t.pressing) ? 1 : 2,
      )
      expect(blocks.map(({ rank }) => rank)).toEqual(expected)
      for (const { at, things } of blocks) {
        expect(things.some(thing => thing.at === at)).toBe(true)
        expect(things.every(thing => thing.at <= at)).toBe(true)
      }
      expect(expected).toEqual([...expected].sort((a, b) => a - b))
      blocks.slice(1).forEach((block, at) => {
        const above = blocks[at]!
        if (above.rank === block.rank) expect(above.at).toBeGreaterThanOrEqual(block.at)
      })
    }
  })

  it('keeps the blocks on screen in their order whatever comes, a new one after the last of its rank', () => {
    for (const seed of SEEDS) {
      const before = placesOf(thingsOf(seed), own).map(({ place }) => place)
      const now = placesOf(thingsOf(seed + 10_000), own)
      const kept = keptPlaces(now, before)
      const order = kept.map(({ place }) => place)
      expect([...order].sort()).toEqual(now.map(({ place }) => place).sort())
      const stayed = before.filter(place => order.includes(place))
      expect(order.filter(place => before.includes(place))).toEqual(stayed)
      for (const [at, { place, rank }] of kept.entries()) {
        if (before.includes(place)) continue
        const after = kept.slice(at + 1).filter(block => before.includes(block.place))
        expect(after.every(block => block.rank > rank)).toBe(true)
        const above = kept[at - 1]
        if (above !== undefined) expect(above.rank).toBeLessThanOrEqual(rank)
      }
    }
  })

  it('remembers where a block that left stood, and where each new one came', () => {
    expect(rememberedPlaces(['a', 'b', 'c'], ['a', 'c'])).toEqual(['a', 'b', 'c'])
    expect(rememberedPlaces(['a', 'b'], ['new', 'a', 'late', 'b', null])).toEqual([
      'new',
      'a',
      'late',
      'b',
      null,
    ])
    for (const seed of SEEDS) {
      const before = placesOf(thingsOf(seed), own).map(({ place }) => place)
      const kept = keptPlaces(placesOf(thingsOf(seed + 10_000), own), before)
      const order = kept.map(({ place }) => place)
      const all = rememberedPlaces(before, order)
      expect(all.filter(place => order.includes(place))).toEqual(order)
      expect(all.filter(place => before.includes(place))).toEqual(before)
    }
  })

  it('is in its own order when nothing is on screen yet', () => {
    const things = thingsOf(7)
    expect(keptPlaces(placesOf(things, own), [])).toEqual(placesOf(things, own))
  })
})

describe('the name at the head of a block', () => {
  const titles = new Map<string, string | null>([
    ['mail', '回信'],
    ['new', null],
  ])
  it.each([
    ['mail', '回信'],
    ['new', '新会话'],
    ['gone', '一个会话'],
    [null, '不属于哪段对话'],
  ])('of %s is %s', (place, name) => {
    expect(placeName(place, titles)).toBe(name)
  })
})

describe('which blocks are open', () => {
  const open = (order: string[], chosen: [string, boolean][]) => [
    ...openPlaces(order, new Map(chosen)),
  ]
  it('opens the first while none is, and nothing when there is no block', () => {
    expect(open(['a', 'b'], [])).toEqual([['a', true]])
    expect(open([], [])).toEqual([])
  })
  it('opens the one that is first now when the open one has left', () => {
    expect(open(['b', 'c'], [['a', true]])).toEqual([
      ['a', true],
      ['b', true],
    ])
  })
  it('does not open a new first one while another is open, nor one the person closed', () => {
    expect(open(['new', 'a'], [['a', true]])).toEqual([['a', true]])
    expect(open(['a', 'b'], [['a', false]])).toEqual([['a', false]])
  })
})
