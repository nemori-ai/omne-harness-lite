import { describe, expect, it } from 'vitest'
import type { Line } from '../src/log.ts'
import { liveRow } from '../src/live.ts'

const MS = 1e6
const every = (kind: string, count: number, gap: number, late = 0): readonly Line[] =>
  Array.from({ length: count }, (_, n) => ({ kind, t: (n * gap + late) * MS, n }) as Line)
const seenWith = (pictures: readonly Line[], share = 0.03): readonly Line[] => [
  { kind: 'asked', t: -40 * MS } as Line,
  ...pictures,
  { kind: 'cost', t: 1000 * MS, ms: 1000, share } as Line,
  { kind: 'bar', t: 1001 * MS, added: [] } as Line,
]
const ticks = every('tick', 60, 16)
const live = {
  at: 0,
  keepsChanging: true,
  ticks,
  system: 0.02,
  seen: seenWith(every('picture', 60, 16, 20)),
}

describe('how live a window was watched', () => {
  it('counts what showed something new, and how old it was', () => {
    expect(liveRow(live)).toMatchObject({
      right: true,
      void: undefined,
      got: { perSecond: 60, age95: 20, firstMs: 60, own: 0.03, system: 0.02 },
    })
  })
  it.each([
    [
      'the same picture again and again',
      every('picture', 60, 16, 20).map(one => ({ ...one, n: 1 })),
    ],
    ['every second picture alone', every('picture', 60, 16, 20).filter((_, n) => n % 2 === 0)],
    ['pictures that are too old', every('picture', 60, 16, 130)],
    ['none at all', []],
  ])('is not right with %s', (_, pictures) => {
    expect(liveRow({ ...live, seen: seenWith(pictures) })).toMatchObject({
      right: false,
      void: undefined,
    })
  })
  it('asks of a window at rest only what it costs, the programs of the system with it', () => {
    const still = { ...live, keepsChanging: false, ticks: [], seen: seenWith([]) }
    expect(liveRow(still)).toMatchObject({ right: true })
    expect(liveRow({ ...still, system: 0.06 })).toMatchObject({ right: false })
  })
  it('says nothing when the window did not change, was not watched to the end, or cannot be read', () => {
    const voidOf = (more: object) => liveRow({ ...live, ...more }).void
    expect(voidOf({ ticks: ticks.slice(1, 31) })).toContain('only 30.0 times')
    expect(voidOf({ seen: [{ kind: 'stopped', t: 0, why: 'no such window' }] })).toContain(
      'no such window',
    )
    const blank = every('picture', 60, 16, 20).map(one => ({ ...one, n: -1 }))
    expect(voidOf({ seen: seenWith(blank) })).toBe('the squares could not be read')
  })
})
