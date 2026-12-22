import { describe, expect, it } from 'vitest'
import { compare, compareByModel, fill, type Planned, type Scored } from '../src/judge.ts'
import { clusteredMean, wilson, zeroSeenUpper } from '../src/statistics.ts'

const plan = (tasks: number, models: readonly string[] = ['a']): readonly Planned[] =>
  models.flatMap(model =>
    Array.from({ length: tasks }, (_, at) => ({
      task: `t${String(at)}`,
      family: `f${String(at)}`,
      model,
      repeat: 1,
    })),
  )
const score = (runs: readonly Planned[], of: (run: Planned, at: number) => number): Scored[] =>
  runs.map((run, at) => ({ ...run, score: of(run, at) }))

describe('the denominator is the plan', () => {
  it('scores a run that never finished as 0 and names it', () => {
    const runs = plan(3)
    const { rows, missing } = fill(
      runs,
      score(runs.slice(0, 2), () => 1),
    )
    expect(rows.map(row => row.score)).toEqual([1, 1, 0])
    expect(missing).toEqual([runs[2]])
  })

  it('refuses a result outside the plan, a run with two results, and a plan that repeats itself', () => {
    const runs = plan(2)
    const [first] = score(runs, () => 1)
    expect(() => fill(runs, [{ ...first!, repeat: 2 }])).toThrow('outside the plan')
    expect(() => fill(runs, [first!, first!])).toThrow('two results')
    expect(() => fill([runs[0]!, runs[0]!], [])).toThrow('twice')
  })
})

describe('quality', () => {
  const runs = plan(200)
  it.each([
    ['same', (at: number) => (at % 2 === 0 ? 1 : 0)],
    ['better', (at: number) => (at % 2 === 0 || at % 5 === 0 ? 1 : 0)],
    ['worse', (at: number) => (at % 2 === 0 && at % 5 !== 0 ? 1 : 0)],
  ] as const)('answers %s', (expected, of) => {
    const base = score(runs, (_, at) => (at % 2 === 0 ? 1 : 0))
    expect(
      compare(
        base,
        score(runs, (_, at) => of(at)),
        0.03,
      ).quality,
    ).toBe(expected)
  })

  it('answers unclear when a few tasks swing both ways', () => {
    const few = plan(12)
    const base = score(few, (_, at) => (at % 2 === 0 ? 1 : 0))
    const swung = score(few, (_, at) => (at % 3 === 0 ? 1 : 0))
    expect(compare(base, swung, 0.03).quality).toBe('unclear')
  })

  it('refuses two sides that ran different plans', () => {
    expect(() =>
      compare(
        score(plan(3), () => 1),
        score(plan(2), () => 1),
        0.03,
      ),
    ).toThrow('same plan')
  })

  it('shows the one model that got worse behind an even total', () => {
    const both = plan(100, ['strong', 'weak'])
    const base = score(both, (_, at) => (at % 2 === 0 ? 1 : 0))
    const candidate = score(both, run => (run.model === 'strong' ? 1 : 0))
    const byModel = compareByModel(base, candidate, 0.03)
    expect(byModel['strong']?.quality).toBe('better')
    expect(byModel['weak']?.quality).toBe('worse')
  })
})

describe('statistics', () => {
  it('knows published intervals', () => {
    const { low, high } = wilson(38, 40)
    expect([low, high].map(value => Number(value.toFixed(3)))).toEqual([0.835, 0.986])
    expect(Number(zeroSeenUpper(40).toFixed(3))).toBe(0.072)
    expect(Number(zeroSeenUpper(300).toFixed(4))).toBe(0.0099)
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 })
    expect(zeroSeenUpper(0)).toBe(1)
  })

  it('widens when rows of one family move together', () => {
    const value = (at: number): number => (at % 20 < 10 ? 1 : 0)
    const rows = (group: (at: number) => string) =>
      Array.from({ length: 200 }, (_, at) => ({ group: group(at), value: value(at) }))
    const width = (of: (at: number) => string): number => {
      const { low, high } = clusteredMean(rows(of), 0.95)
      return high - low
    }
    expect(width(at => String(Math.floor(at / 10)))).toBeGreaterThan(2 * width(String))
    expect(() => clusteredMean([], 0.95)).toThrow('no rows')
  })
})
