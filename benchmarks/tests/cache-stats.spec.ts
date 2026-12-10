import { describe, expect, it } from 'vitest'
import { seeded } from '../src/suites/cache-space.ts'
import {
  efficiencyOf,
  pairedOf,
  sessionsFor,
  sessionsOf,
  summaryOf,
  upperBound,
} from '../src/suites/cache-stats.ts'

const session = (read: number, lost: number) => ({
  name: 's',
  requests: 3,
  read,
  lost,
  unexplained: 0,
})

/** Numbers between 0 and 1 by a seed, about a centre: the sum of four uniform draws, scaled. */
function drawsOf(seed: number, count: number, centre: number, width: number): number[] {
  const next = seeded(seed)
  return Array.from({ length: count }, () => {
    let sum = 0
    for (let draw = 0; draw < 4; draw += 1) sum += next() / 2 ** 32
    return centre + (sum / 4 - 0.5) * width
  })
}

describe('the hit efficiency of a session', () => {
  it('is what it read over what it read and lost, and none where it could read nothing', () => {
    expect(efficiencyOf(session(900, 100))).toBe(0.9)
    expect(efficiencyOf(session(0, 50))).toBe(0)
    expect(efficiencyOf(session(0, 0))).toBeNull()
  })
})

describe('the summary of a sample of sessions', () => {
  it('gives the count, the mean, the median and the deviation', () => {
    const summary = summaryOf([0.5, 0.7, 0.9, 1])
    expect(summary.n).toBe(4)
    expect(summary.mean).toBeCloseTo(0.775, 12)
    expect(summary.median).toBeCloseTo(0.8, 12)
    expect(summary.deviation).toBeCloseTo(Math.sqrt(0.1475 / 3), 12)
  })

  it('gives an interval that holds the mean, the same for the same seed, narrower over more sessions', () => {
    const few = drawsOf(7, 20, 0.9, 0.4)
    const many = drawsOf(7, 320, 0.9, 0.4)
    const [a, b] = [summaryOf(few, 3), summaryOf(many, 3)]
    if (a.interval === null || b.interval === null) throw new Error('no interval')
    expect(a.interval.low).toBeLessThanOrEqual(a.mean)
    expect(a.interval.high).toBeGreaterThanOrEqual(a.mean)
    expect(summaryOf(few, 3).interval).toEqual(a.interval)
    expect(summaryOf(few, 4).interval).not.toEqual(a.interval)
    expect(b.interval.high - b.interval.low).toBeLessThan((a.interval.high - a.interval.low) / 2)
  })

  it('gives no interval for one session, one of no width for sessions that are all the same, and refuses none', () => {
    expect(summaryOf([0.8]).interval).toBeNull()
    const flat = summaryOf([0.8, 0.8, 0.8]).interval
    expect(flat?.low).toBeCloseTo(0.8, 12)
    expect(flat?.high).toBeCloseTo(0.8, 12)
    expect(() => summaryOf([])).toThrow('no session')
  })

  // The control of the interval itself: over many samples of a known mean it holds that mean about 95 times of 100.
  it('holds the mean the sample was drawn about in about 95 of 100 samples', () => {
    const samples = 400
    let held = 0
    for (let at = 0; at < samples; at += 1) {
      const { interval } = summaryOf(drawsOf(1000 + at, 40, 0.8, 0.6), at + 1)
      if (interval !== null && interval.low <= 0.8 && interval.high >= 0.8) held += 1
    }
    console.log(`interval: held the mean in ${String(held)} of ${String(samples)} samples of 40`)
    expect(held / samples).toBeGreaterThan(0.9)
    expect(held / samples).toBeLessThan(0.985)
  })
})

describe('the most a share can be when it was seen so many times', () => {
  it('is 1 - 0.05^(1/n) when it was never seen, a little under three over n', () => {
    expect(upperBound(0, 100)).toBeCloseTo(1 - 0.05 ** 0.01, 12)
    expect(upperBound(0, 100)).toBeLessThan(0.03)
    expect(upperBound(0, 100)).toBeGreaterThan(0.029)
    expect(upperBound(0, 1)).toBeCloseTo(0.95, 12)
  })

  it('is the bound of Clopper and Pearson when it was seen', () => {
    // One of a hundred: 0.0466 at 95 of 100, one-sided.
    expect(upperBound(1, 100)).toBeCloseTo(0.04656, 4)
    // By its definition: at the bound, seeing this few or fewer has the chance 0.05.
    const atMost = (events: number, n: number, share: number): number => {
      let sum = 0
      for (let seen = 0; seen <= events; seen += 1) {
        let ways = 1
        for (let pick = 0; pick < seen; pick += 1) ways = (ways * (n - pick)) / (pick + 1)
        sum += ways * share ** seen * (1 - share) ** (n - seen)
      }
      return sum
    }
    for (const [events, n] of [
      [5, 50],
      [2, 40],
      [12, 300],
    ] as const)
      expect(atMost(events, n, upperBound(events, n))).toBeCloseTo(0.05, 6)
    expect(upperBound(3, 3)).toBe(1)
    expect(upperBound(2, 100)).toBeGreaterThan(upperBound(1, 100))
  })

  it('refuses a count that is none', () => {
    for (const [events, n] of [
      [-1, 10],
      [11, 10],
      [1, 0],
      [0.5, 10],
    ] as const)
      expect(() => upperBound(events, n)).toThrow('no count of events')
  })
})

describe('how many sessions a margin takes', () => {
  it('is the square of 1.96 deviations over the margin, rounded up, and two at least', () => {
    expect(sessionsFor(0.1, 0.02)).toBe(97)
    expect(sessionsFor(0.2, 0.02)).toBe(385)
    expect(sessionsFor(0, 0.02)).toBe(2)
  })
})

describe('two versions on the same sessions', () => {
  const names = Array.from({ length: 60 }, (_, at) => `session ${String(at)}`)
  const base = new Map(names.map((name, at) => [name, drawsOf(11, 60, 0.85, 0.3)[at] as number]))
  const shifted = (by: number, noiseSeed: number) =>
    new Map(
      names.map((name, at) => [
        name,
        (base.get(name) as number) + by + ((drawsOf(noiseSeed, 60, 0, 0.02)[at] as number) - 0),
      ]),
    )

  it('show no difference between a version and itself', () => {
    const same = pairedOf(base, base)
    expect(same.n).toBe(60)
    expect(same.difference?.mean).toBe(0)
    expect(same.difference?.interval).toEqual({ low: 0, high: 0 })
    expect(same.verdict).toBe('no difference shown')
    expect(same.chance).toBe(1)
  })

  it('show a candidate higher or lower where the interval of the differences leaves nought out', () => {
    const higher = pairedOf(base, shifted(0.03, 5))
    expect(higher.verdict).toBe('higher')
    expect(higher.difference?.interval?.low).toBeGreaterThan(0)
    expect(higher.chance).toBeLessThan(0.01)
    const lower = pairedOf(base, shifted(-0.03, 5))
    expect(lower.verdict).toBe('lower')
    expect(lower.difference?.interval?.high).toBeLessThan(0)
  })

  // The control of the verdict itself: with nothing but scatter about nought, a difference is shown about 5 times of 100.
  it('show none, about 95 times of 100, where the differences only scatter about nought', () => {
    const trials = 200
    let none = 0
    for (let at = 0; at < trials; at += 1)
      if (pairedOf(base, shifted(0, 500 + at), at + 1).verdict === 'no difference shown') none += 1
    console.log(
      `paired: no difference shown in ${String(none)} of ${String(trials)} trials of scatter alone`,
    )
    expect(none / trials).toBeGreaterThan(0.9)
    expect(none / trials).toBeLessThan(0.99)
  })

  it('compare only the sessions both walked, and name the rest', () => {
    const fewer = new Map([...base].slice(0, 10))
    const other = new Map([...base].slice(5, 20))
    const paired = pairedOf(fewer, other)
    expect(paired.n).toBe(5)
    expect(paired.alone).toHaveLength(15)
    expect(pairedOf(fewer, new Map([['another', 1]]))).toMatchObject({
      n: 0,
      verdict: 'nothing to compare',
      difference: null,
    })
  })
})

describe('the sessions of a result', () => {
  it('are one for each scenario, its requests summed, whatever commas its name holds', () => {
    const reading = (name: string, value: number) => ({ name, kind: 'count', value })
    const sessions = sessionsOf([
      reading(
        'tokens of the request, space: coding, words, nothing, single, few, marks, request 1',
        100,
      ),
      reading('cache read, space: coding, words, nothing, single, few, marks, request 1', 0),
      reading(
        'tokens of the request, space: coding, words, nothing, single, few, marks, request 2',
        150,
      ),
      reading('cache read, space: coding, words, nothing, single, few, marks, request 2', 100),
      reading(
        'cache lost as expired, space: coding, words, nothing, single, few, marks, request 2',
        20,
      ),
      reading(
        'cache lost for no reason given, space: coding, words, nothing, single, few, marks, request 2',
        5,
      ),
      reading('tokens of the request, fork, child request 1', 80),
      reading('cache read, fork, child request 1', 60),
      reading('hit efficiency, fork', 1),
      reading('cache written, fork, child request 1', 20),
    ])
    expect(sessions).toEqual([
      {
        name: 'space: coding, words, nothing, single, few, marks',
        requests: 2,
        read: 100,
        lost: 25,
        unexplained: 5,
      },
      { name: 'fork', requests: 1, read: 60, lost: 0, unexplained: 0 },
    ])
  })
})

describe('the page of the statistics', () => {
  const reading = (name: string, value: number) => ({ name, kind: 'count', value })
  const sessionOf = (name: string, read: number, lost: number, none = 0) => [
    reading(`tokens of the request, ${name}, request 1`, read + lost + 10),
    reading(`cache read, ${name}, request 1`, read),
    reading(`cache lost for a reason given, ${name}, request 1`, lost - none),
    reading(`cache lost for no reason given, ${name}, request 1`, none),
  ]
  const result = (shift: number, none = 0) => ({
    tier: 'sample',
    readings: [
      ...sessionOf(
        'sample 1: coding, words, nothing, single, few, marks',
        900 + shift,
        100 - shift,
      ),
      ...sessionOf(
        'sample 2: coding, image-in, wait-past, fork, long, marks; then model-switch',
        700 + shift,
        300 - shift,
        none,
      ),
      ...sessionOf(
        'sample 3: reviewer, words, nothing, single, few, marks',
        800 + shift,
        200 - shift,
      ),
    ],
  })

  it('tells the sessions, the mean with its interval, what was never seen with its bound, and each value of each axis', async () => {
    const { pageOf } = await import('../src/suites/cache-stats-report.ts')
    const page = pageOf(result(0), 'a sample')
    expect(page).toContain('Sessions: 3, of 3 requests; 3 of them could read something.')
    expect(page).toContain('mean over sessions: **80.0%**')
    expect(page).toContain('**0 of 3**; at 95 of 100 no more than 63.2%')
    expect(page).toContain('| content | words | 2 | 85.0% |')
    expect(page).toContain(
      '| between | wait-past | 1 | 70.0% | no interval under two sessions | 70.0% |',
    )
    const seen = pageOf(result(0, 40), 'a sample')
    expect(seen).toContain('**1 of 3**')
    expect(seen).toContain(
      'They are: sample 2: coding, image-in, wait-past, fork, long, marks; then model-switch.',
    )
  })

  it('compares two results session by session, and does not call a difference whose interval holds nought better or worse', async () => {
    const { comparedPage } = await import('../src/suites/cache-stats-report.ts')
    const same = comparedPage(result(0), result(0))
    expect(same).toContain('Sessions both walked: 3')
    expect(same).toContain('**+0.00 points**')
    expect(same).toContain('Verdict: **no difference shown** (the interval holds nought')
    const higher = comparedPage(result(0), result(50))
    expect(higher).toContain('**+5.00 points**')
    expect(higher).toContain('Verdict: **higher**.')
  })
})
