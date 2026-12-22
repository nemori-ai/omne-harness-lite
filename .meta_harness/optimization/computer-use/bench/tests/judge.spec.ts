import { describe, expect, it } from 'vitest'
import {
  compare,
  compareByModel,
  compareBySlice,
  fill,
  type Planned,
  type Rule,
  type Scored,
} from '../src/judge.ts'
import { clusteredDraws, doubt, holm, middle, wilson, zeroSeenUpper } from '../src/statistics.ts'

const run = (at: number, more: Partial<Planned> = {}): Planned => ({
  task: `t${String(at)}`,
  family: `f${String(at)}`,
  model: 'a',
  repeat: 1,
  slices: { language: 'zh' },
  ...more,
})
const plan = (tasks: number, more: (at: number) => Partial<Planned> = () => ({})): Planned[] =>
  Array.from({ length: tasks }, (_, at) => run(at, more(at)))
const score = (runs: readonly Planned[], of: (run: Planned, at: number) => number): Scored[] =>
  runs.map((one, at) => ({ ...one, score: of(one, at) }))
const rule: Rule = { epsilon: 0.03, families: 10, models: ['a'] }
const half = (_: Planned, at: number): number => (at % 2 === 0 ? 1 : 0)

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

  it('keeps the family of the plan, whatever the result says', () => {
    const [planned] = plan(1)
    const said = { ...planned!, family: 'another', score: 1 }
    expect(fill([planned!], [said]).rows[0]?.family).toBe('f0')
  })

  it('refuses a result outside the plan, and either side with a run twice', () => {
    const runs = plan(2)
    const [first] = score(runs, () => 1)
    expect(() => fill(runs, [{ ...first!, repeat: 2 }])).toThrow('outside the plan')
    expect(() => fill(runs, [first!, first!])).toThrow('results has the same run twice')
    expect(() => fill([runs[0]!, runs[0]!], [])).toThrow('plan has the same run twice')
  })
})

describe('quality', () => {
  const runs = plan(200)
  it.each([
    ['same', (at: number) => (at % 2 === 0 ? 1 : 0)],
    ['better', (at: number) => (at % 2 === 0 || at % 5 === 0 ? 1 : 0)],
    ['worse', (at: number) => (at % 2 === 0 && at % 5 !== 0 ? 1 : 0)],
  ] as const)('answers %s', (expected, of) => {
    const candidate = score(runs, (_, at) => of(at))
    expect(compare(score(runs, half), candidate, rule).quality).toBe(expected)
  })

  it('answers unclear when a few tasks swing both ways', () => {
    const few = plan(12)
    const swung = score(few, (_, at) => (at % 3 === 0 ? 1 : 0))
    expect(compare(score(few, half), swung, rule)).toMatchObject({
      quality: 'unclear',
      short: false,
    })
  })

  it('never decides from too few families, however even the numbers', () => {
    const one = plan(1)
    expect(
      compare(
        score(one, () => 1),
        score(one, () => 1),
        rule,
      ).quality,
    ).toBe('unclear')
    expect(
      compare(
        score(one, () => 0),
        score(one, () => 1),
        rule,
      ).quality,
    ).toBe('unclear')
    const kin = plan(20, () => ({ family: 'one' }))
    const flipped = score(kin, (_, at) => (at === 0 ? 1 : 0))
    expect(
      compare(
        score(kin, () => 0),
        flipped,
        rule,
      ),
    ).toMatchObject({
      quality: 'unclear',
      short: true,
      families: 1,
    })
  })

  it('refuses sides that did not run the same plan, in every way that can happen', () => {
    const [a, b] = plan(2)
    const base = score([a!, b!], () => 0)
    const twice = score([a!, a!], () => 1)
    expect(() => compare(base, twice, rule)).toThrow('candidate has the same run twice')
    expect(() =>
      compare(
        twice,
        score([a!], () => 1),
        rule,
      ),
    ).toThrow('base has the same run twice')
    expect(() =>
      compare(
        base,
        score([a!], () => 1),
        rule,
      ),
    ).toThrow('same plan')
    const moved = score([a!, { ...b!, family: 'other' }], () => 0)
    expect(() => compare(base, moved, rule)).toThrow('two families')
  })

  it('weighs models equally, however often each one ran', () => {
    const tasks = plan(40)
    const uneven = tasks.flatMap(one => [
      ...[1, 2, 3].map(repeat => ({ ...one, repeat })),
      { ...one, model: 'b' },
    ])
    const candidate = score(uneven, one => (one.model === 'a' ? 1 : 0))
    const both = { ...rule, models: ['a', 'b'] }
    expect(
      compare(
        score(uneven, () => 0.5),
        candidate,
        both,
      ),
    ).toMatchObject({
      quality: 'same',
      difference: 0,
    })
  })
})

describe('the guards', () => {
  const both = { ...rule, models: ['strong', 'weak'] }
  const runs = plan(100).flatMap(one => both.models.map(model => ({ ...one, model })))

  it('shows the one model that got worse behind an even total', () => {
    const base = score(runs, () => 0.5)
    const candidate = score(runs, one => (one.model === 'strong' ? 1 : 0))
    const byModel = compareByModel(base, candidate, both)
    expect(byModel['strong']?.quality).toBe('better')
    expect(byModel['weak']?.quality).toBe('worse')
  })

  it('refuses a comparison in which a model of the rule did not run', () => {
    const only = runs.filter(one => one.model === 'strong')
    const one = score(only, () => 1)
    expect(() => compareByModel(one, one, both)).toThrow('exactly the models')
  })

  it('shows the language that collapsed behind an even total, and says when a cell is too thin', () => {
    const tasks = plan(200, at => ({
      slices: { language: at < 40 ? 'ru' : at < 45 ? 'ar' : 'zh' },
    }))
    const base = score(tasks, () => 0.5)
    const candidate = score(tasks, (_, at) => (at < 40 ? 0.25 : at >= 180 ? 1 : 0.5))
    expect(compare(base, candidate, { ...rule, epsilon: 0.05 }).quality).toBe('same')
    const cells = compareBySlice('language', base, candidate, rule)
    expect([cells['ru']?.worse, cells['zh']?.worse, cells['ar']?.worse]).toEqual([
      true,
      false,
      'too-few',
    ])
    expect(() => compareBySlice('level', base, candidate, rule)).toThrow('has no level')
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
    const rows = (group: (at: number) => string) =>
      Array.from({ length: 200 }, (_, at) => ({ group: group(at), value: at % 20 < 10 ? 1 : 0 }))
    const width = (of: (at: number) => string): number => {
      const { low, high } = middle(clusteredDraws(rows(of)), 0.95)
      return high - low
    }
    expect(width(at => String(Math.floor(at / 10)))).toBeGreaterThan(2 * width(String))
    expect(() => clusteredDraws([])).toThrow('no rows')
  })

  it('corrects for reading many cells, and never claims no doubt at all', () => {
    expect(holm([0.01, 0.04, 0.03])).toEqual([0.03, 0.06, 0.06])
    expect(doubt([1, 2, 3, 4])).toBe(0.25)
    expect(doubt([-1, 0, 1])).toBe(1)
  })
})
