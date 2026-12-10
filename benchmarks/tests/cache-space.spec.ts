import { describe, expect, it } from 'vitest'
import {
  AXES,
  AXIS_NAMES,
  EXCLUDED,
  allowed,
  drawn,
  excludedWhy,
  nameOf,
  pairsToCover,
  pairwise,
  uncovered,
  type Axis,
} from '../src/suites/cache-space.ts'

const rows = pairwise()

describe('the space of what a session context is made of', () => {
  it('names six axes, and every value once', () => {
    expect(AXIS_NAMES).toEqual(['layers', 'content', 'between', 'topology', 'scale', 'engine'])
    for (const axis of AXIS_NAMES) expect(new Set(AXES[axis]).size).toBe(AXES[axis].length)
  })

  it('excludes a pair only with a reason, between two values that are there, of two different axes', () => {
    const there = ([axis, value]: readonly [Axis, string]) =>
      (AXES[axis] as readonly string[]).includes(value)
    for (const each of EXCLUDED) {
      expect([each.a, there(each.a), each.b, there(each.b)]).toEqual([each.a, true, each.b, true])
      expect(each.a[0]).not.toBe(each.b[0])
      expect(each.why.length).toBeGreaterThan(20)
      expect(excludedWhy(each.b, each.a)).toBe(each.why)
    }
    expect(excludedWhy(['layers', 'coding'], ['content', 'words'])).toBeNull()
  })

  it('counts as its cells every pair of values of two axes, less those excluded', () => {
    let every = 0
    AXIS_NAMES.forEach((first, at) => {
      for (const second of AXIS_NAMES.slice(at + 1))
        every += AXES[first].length * AXES[second].length
    })
    expect(pairsToCover()).toHaveLength(every - EXCLUDED.length)
  })
})

describe('the combinations that hold every pair', () => {
  it('leave no pair out that a session may hold', () => {
    console.log(
      `pairwise: ${String(rows.length)} combinations for ${String(pairsToCover().length)} pairs`,
    )
    expect(uncovered(rows)).toEqual([])
  })

  it('hold no pair that is excluded, and no combination twice', () => {
    expect(rows.filter(row => !allowed(row))).toEqual([])
    expect(new Set(rows.map(nameOf)).size).toBe(rows.length)
  })

  it('are the same every time they are built', () => {
    expect(pairwise().map(nameOf)).toEqual(rows.map(nameOf))
  })

  // The control of the check itself: a set with a combination taken away leaves pairs out.
  it('leave pairs out once one of them is taken away', () => {
    const left = rows.map((_, at) => uncovered(rows.filter((__, other) => other !== at)).length)
    expect(left.filter(count => count === 0)).toEqual([])
  })

  it('are no more than three times the fewest that could hold the two longest axes', () => {
    const [longest, second] = AXIS_NAMES.map(axis => AXES[axis].length).sort((a, b) => b - a)
    expect(rows.length).toBeGreaterThanOrEqual((longest ?? 0) * (second ?? 0) - EXCLUDED.length)
    expect(rows.length).toBeLessThanOrEqual(3 * (longest ?? 0) * (second ?? 0))
  })
})

describe('a combination drawn by a seed', () => {
  it('is the same for the same seed, may be held, and differs across seeds', () => {
    const seeds = Array.from({ length: 400 }, (_, at) => at + 1)
    const names = seeds.map(seed => nameOf(drawn(seed)))
    expect(seeds.map(seed => nameOf(drawn(seed)))).toEqual(names)
    expect(seeds.filter(seed => !allowed(drawn(seed)))).toEqual([])
    const distinct = new Set(names).size
    console.log(`drawn: ${String(distinct)} distinct combinations of 400 seeds`)
    expect(distinct).toBeGreaterThan(300)
    // Every value of every axis is drawn by some seed.
    for (const axis of AXIS_NAMES)
      expect(new Set(seeds.map(seed => drawn(seed)[axis])).size).toBe(AXES[axis].length)
  })
})

describe('the scenarios made of the combinations', () => {
  it('are one for each combination of its engine, each under a name of its own', async () => {
    const { spaceScenarios } = await import('../src/suites/cache.ts')
    const marks = spaceScenarios('marks')
    const automatic = spaceScenarios('automatic')
    expect(marks.length + automatic.length).toBe(rows.length)
    expect(new Set([...marks, ...automatic].map(each => each.name)).size).toBe(rows.length)
    console.log(
      `space: ${String(marks.length)} scenarios by marks, ${String(automatic.length)} by an upstream that caches by itself`,
    )
    // What happens between two rounds leaves a round after it, where the change it makes has a request to show in.
    for (const scenario of marks) {
      const made = scenario.acts.flatMap((act, at) =>
        'makes' in act && act.makes != null && act.kind !== 'round' ? [at] : [],
      )
      for (const at of made)
        expect([
          scenario.name,
          scenario.acts.slice(at + 1).some(act => act.kind === 'round'),
        ]).toEqual([scenario.name, true])
    }
  })
})
