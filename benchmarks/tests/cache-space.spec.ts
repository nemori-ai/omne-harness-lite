import { describe, expect, it } from 'vitest'
import {
  AXES,
  AXIS_NAMES,
  EXCLUDED,
  UNWALKED,
  allowed,
  drawn,
  excludedWhy,
  JOINS_EXPIRY,
  nameOf,
  pairsToCover,
  pairwise,
  sampled,
  uncovered,
  type Axis,
} from '../src/suites/cache-space.ts'

const rows = pairwise()

describe('the space of what a session context is made of', () => {
  it('names six axes, and every value once', () => {
    expect(AXIS_NAMES).toEqual(['layers', 'content', 'between', 'topology', 'scale', 'engine'])
    for (const axis of AXIS_NAMES) expect(new Set(AXES[axis]).size).toBe(AXES[axis].length)
    // What the lab cannot walk is of no axis, and says why.
    for (const each of UNWALKED)
      expect([
        each.value,
        (AXES[each.axis] as readonly string[]).includes(each.value),
        each.why.length > 20,
      ]).toEqual([each.value, false, true])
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
  it('mark the command that gives the session a resident, and no other, as one whose change of the tools waits', async () => {
    const { spaceScenarios } = await import('../src/suites/cache.ts')
    const waiting = (name: string): number =>
      spaceScenarios('marks')
        .filter(each => each.name.includes(name))
        .flatMap(each => each.acts)
        .filter(act => act.kind === 'command' && act.waits === true).length
    const admitted = rows.filter(row => row.between === 'resident-admitted').length
    expect([admitted > 0, waiting('resident-admitted')]).toEqual([true, admitted])
    expect(waiting('reload-rewritten') + waiting('manual-compact') + waiting('nothing')).toBe(0)
  })

  it('wait within the lifetime of whichever upstream it walks, measured in minutes on one and seconds on the other', async () => {
    const { spaceScenarios } = await import('../src/suites/cache.ts')
    const waits = (engine: 'marks' | 'automatic', makes: string | null): readonly string[] =>
      spaceScenarios(engine).flatMap(scenario =>
        scenario.acts.flatMap(act =>
          act.kind === 'wait' && act.makes === makes ? [act.duration] : [],
        ),
      )
    // The default the release walks without naming a model keeps an entry 20 minutes: a wait within it has to be under that.
    // Waiting past the lifetime is excluded on that upstream: its simulated semantics were never measured against one.
    expect(new Set(waits('automatic', null))).toEqual(new Set(['10s']))
    expect(waits('automatic', 'expired')).toEqual([])
    expect(new Set(waits('marks', null))).toEqual(new Set(['30m']))
    expect(new Set(waits('marks', 'expired'))).toEqual(new Set(['2h']))
  })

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

describe('a session drawn by a seed, in which more than one thing may happen', () => {
  const seeds = Array.from({ length: 300 }, (_, at) => at + 1)
  const drawnOnce = seeds.map(seed => sampled(seed))

  it('is the same for the same seed, on an upstream that caches by marks, and holds nothing that is excluded', () => {
    expect(seeds.map(seed => sampled(seed))).toEqual(drawnOnce)
    for (const each of drawnOnce) {
      expect(each.first.engine).toBe('marks')
      expect(allowed(each.first)).toBe(true)
      for (const later of each.later) {
        expect(later).not.toBe('nothing')
        expect(later).not.toBe(each.first.between)
        expect(allowed({ ...each.first, between: later })).toBe(true)
      }
      expect(new Set(each.later).size).toBe(each.later.length)
    }
  })

  it('joins two things with no round between only where the first is a lifetime that ran out and the cost model has the cell', () => {
    const joined = drawnOnce.flatMap(each => {
      const happens = [each.first.between, ...each.later]
      return each.joined.map(at => [happens[at], happens[at + 1]] as const)
    })
    for (const [before, after] of joined) {
      expect(before).toBe('wait-past')
      expect(JOINS_EXPIRY).toContain(after)
    }
    const text = (each: (typeof drawnOnce)[number]) => JSON.stringify(each)
    const distinct = new Set(drawnOnce.map(text)).size
    const several = drawnOnce.filter(each => each.later.length > 0).length
    console.log(
      `sampled: ${String(distinct)} distinct sessions of 300 seeds, ${String(several)} with more than one thing, ${String(joined.length)} joined pairs`,
    )
    expect(distinct).toBeGreaterThan(280)
    expect(several).toBeGreaterThan(120)
    expect(joined.length).toBeGreaterThan(3)
  })

  it('becomes a scenario under a name of its own, the things that happen in the order drawn', async () => {
    const { sampleScenarios } = await import('../src/suites/cache.ts')
    const scenarios = sampleScenarios(300)
    expect(new Set(scenarios.map(each => each.name)).size).toBe(300)
    const two = drawnOnce.findIndex(
      each => each.first.between === 'wait-past' && each.joined.includes(0),
    )
    expect(two).toBeGreaterThanOrEqual(0)
    // Joined: the wait is followed at once by what happens next, no round between the two.
    const acts = scenarios[two]?.acts ?? []
    const wait = acts.findIndex(act => act.kind === 'wait' && act.makes === 'expired')
    expect(acts[wait + 1]?.kind).not.toBe('round')
  })
})
