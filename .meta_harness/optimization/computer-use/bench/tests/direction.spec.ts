import { expect, it } from 'vitest'
import { mostSpeedup, rankReplacements, slopeOf } from '../src/direction.ts'
import type { Scored } from '../src/judge.ts'

const rows = (passed: number): Scored[] =>
  Array.from({ length: 100 }, (_, at) => ({
    task: `t${String(at)}`,
    family: `f${String(at)}`,
    model: 'a',
    repeat: 1,
    slices: {},
    score: at < passed ? 1 : 0,
  }))

it('puts the link whose replacement gains most first', () => {
  const ranked = rankReplacements(
    rows(40),
    { observed: rows(45), judged: rows(70), routed: rows(40) },
    { epsilon: 0.03, families: 10, models: ['a'] },
  )
  expect(ranked.map(({ link }) => link)).toEqual(['judged', 'observed', 'routed'])
  expect(ranked[0]?.gain).toMatchObject({ quality: 'better', difference: 0.3 })
  expect(ranked[2]?.gain.quality).toBe('same')
})

it('tells a knob that moves its reading from one that does not', () => {
  expect(slopeOf({ setting: 2, reading: 0.4 }, { setting: 4, reading: 0.8 })).toEqual({
    kind: 'moves',
    perUnit: 0.2,
  })
  expect(slopeOf({ setting: 2, reading: 0.4 }, { setting: 4, reading: 0.4 }).kind).toBe('dead')
  expect(() => slopeOf({ setting: 2, reading: 0 }, { setting: 2, reading: 1 })).toThrow('different')
})

it('bounds what speeding up one part can bring', () => {
  expect(mostSpeedup(5, 10)).toBe(2)
  expect(mostSpeedup(0.0127, 8.293)).toBeLessThan(1.05)
  expect(mostSpeedup(3, 3)).toBe(Infinity)
  expect(() => mostSpeedup(4, 3)).toThrow('within its whole')
})
