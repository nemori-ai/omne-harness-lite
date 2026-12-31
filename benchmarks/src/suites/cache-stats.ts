/**
 * The statistics of the cache suite over a sample of sessions: an interval for a mean, a bound for what was never
 * seen, and two versions compared on the same sessions. A session is the unit: the requests of one are not
 * independent of each other, so no count of requests is treated as a count of draws.
 */
import { seeded } from './cache-space.ts'

const CONFIDENCE = 0.95
const RESAMPLES = 4000

/** What one session read and lost, summed over its requests. */
export type SessionCounts = Readonly<{
  name: string
  requests: number
  read: number
  lost: number
  unexplained: number
}>

/** The hit efficiency of a session: what it read over what it read and lost. Null where it could read nothing. */
export const efficiencyOf = (session: SessionCounts): number | null =>
  session.read + session.lost === 0 ? null : session.read / (session.read + session.lost)

export type Summary = Readonly<{
  n: number
  mean: number
  median: number
  deviation: number
  /** The interval of the mean at 95 of 100, by resampling the sessions; null under two of them. */
  interval: Readonly<{ low: number; high: number }> | null
}>

const meanOf = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length

const quantile = (sorted: readonly number[], share: number): number => {
  const at = (sorted.length - 1) * share
  const below = Math.floor(at)
  const above = Math.ceil(at)
  return (
    (sorted[below] as number) +
    ((sorted[above] as number) - (sorted[below] as number)) * (at - below)
  )
}

/** The percentile bootstrap of a mean: the sessions are drawn again with replacement, the same draws for the same seed. */
function meanInterval(values: readonly number[], seed: number): Summary['interval'] {
  if (values.length < 2) return null
  const next = seeded(seed)
  const means = Array.from({ length: RESAMPLES }, () => {
    let sum = 0
    for (let draw = 0; draw < values.length; draw += 1)
      sum += values[next() % values.length] as number
    return sum / values.length
  }).sort((a, b) => a - b)
  const tail = (1 - CONFIDENCE) / 2
  return { low: quantile(means, tail), high: quantile(means, 1 - tail) }
}

function momentsOf(values: readonly number[]): Omit<Summary, 'interval'> {
  const mean = meanOf(values)
  const sorted = [...values].sort((a, b) => a - b)
  const spread =
    values.length < 2
      ? 0
      : Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1))
  return { n: values.length, mean, median: quantile(sorted, 0.5), deviation: spread }
}

export function summaryOf(values: readonly number[], seed = 1): Summary {
  if (values.length === 0) throw new RangeError('no session to take statistics over')
  return { ...momentsOf(values), interval: meanInterval(values, seed) }
}

/** The chance that Student's t of so many degrees lies within a `t` either way: its kernel, integrated on the angle whose tangent is t over the root of the degrees. */
function withinOf(degrees: number): (t: number) => number {
  const kernel = (angle: number): number => Math.cos(angle) ** (degrees - 1)
  const STEPS = 2000
  const simpson = (to: number): number => {
    const step = to / STEPS
    let sum = kernel(0) + kernel(to)
    for (let at = 1; at < STEPS; at += 1) sum += kernel(at * step) * (at % 2 === 0 ? 2 : 4)
    return (sum * step) / 3
  }
  const whole = simpson(Math.PI / 2)
  return t => simpson(Math.atan(t / Math.sqrt(degrees))) / whole
}

/** How far either way Student's t of so many degrees lies 95 times of 100: found by halving, on the distribution itself. */
export function studentBound(degrees: number): number {
  if (!(degrees >= 1)) throw new RangeError(`${String(degrees)} is no count of degrees`)
  const known = BOUNDS.get(degrees)
  if (known !== undefined) return known
  const within = withinOf(degrees)
  let [low, high] = [0, 1e6]
  for (let step = 0; step < 80; step += 1) {
    const middle = (low + high) / 2
    if (within(middle) < CONFIDENCE) low = middle
    else high = middle
  }
  BOUNDS.set(degrees, high)
  return high
}
const BOUNDS = new Map<number, number>()

/**
 * The summary of a handful of repetitions of one thing, too few to draw again from: the interval of the mean is
 * Student's, which takes the repetitions to scatter about their mean as a normal quantity does.
 */
export function fewOf(values: readonly number[]): Summary {
  if (values.length === 0) throw new RangeError('no repetition to take statistics over')
  const { n, mean, median, deviation } = momentsOf(values)
  if (n < 2) return { n, mean, median, deviation, interval: null }
  const half = (studentBound(n - 1) * deviation) / Math.sqrt(n)
  return { n, mean, median, deviation, interval: { low: mean - half, high: mean + half } }
}

/**
 * The most a share can be, at 95 of 100, when `events` of `n` independent draws showed it (Clopper and Pearson).
 * With none seen it is 1 - 0.05^(1/n), a little under 3/n.
 */
export function upperBound(events: number, n: number): number {
  if (!Number.isInteger(events) || !Number.isInteger(n) || events < 0 || n <= 0 || events > n)
    throw new RangeError(`${String(events)} of ${String(n)} is no count of events`)
  if (events === n) return 1
  const alpha = 1 - CONFIDENCE
  if (events === 0) return 1 - alpha ** (1 / n)
  // The share at which seeing this few or fewer has the chance alpha: found by halving, on the binomial itself.
  const atMost = (share: number): number => {
    let term = (1 - share) ** n
    let sum = term
    for (let seen = 1; seen <= events; seen += 1) {
      term *= ((n - seen + 1) / seen) * (share / (1 - share))
      sum += term
    }
    return sum
  }
  let [low, high] = [events / n, 1]
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2
    if (atMost(middle) > alpha) low = middle
    else high = middle
  }
  return high
}

/** How many sessions give a mean within `margin` at 95 of 100, for the deviation a pilot measured. */
export const sessionsFor = (deviation: number, margin: number): number =>
  Math.max(2, Math.ceil(((1.96 * deviation) / margin) ** 2))

export type Paired = Readonly<{
  /** Sessions both versions walked, by their name. */
  n: number
  /** Names only one of the two has: not compared. */
  alone: readonly string[]
  /** Candidate less base, per session. */
  difference: Summary | null
  /** The chance of a mean difference this far from none if the two were the same: signs flipped at random. */
  chance: number | null
  verdict: 'higher' | 'lower' | 'no difference shown' | 'nothing to compare'
}>

/** Two versions on the same sessions: the differences session by session, their interval, and a sign-flip test of their mean. */
export function pairedOf(
  base: ReadonlyMap<string, number>,
  candidate: ReadonlyMap<string, number>,
  seed = 1,
): Paired {
  const both = [...base.keys()].filter(name => candidate.has(name))
  const alone = [
    ...[...base.keys()].filter(name => !candidate.has(name)),
    ...[...candidate.keys()].filter(name => !base.has(name)),
  ]
  if (both.length === 0)
    return { n: 0, alone, difference: null, chance: null, verdict: 'nothing to compare' }
  const differences = both.map(name => (candidate.get(name) as number) - (base.get(name) as number))
  const difference = summaryOf(differences, seed)
  const observed = Math.abs(difference.mean)
  const next = seeded(seed ^ 0x5bd1e995)
  let asFar = 0
  for (let flip = 0; flip < RESAMPLES; flip += 1) {
    let sum = 0
    for (const value of differences) sum += next() % 2 === 0 ? value : -value
    if (Math.abs(sum / differences.length) >= observed - 1e-15) asFar += 1
  }
  const chance = (asFar + 1) / (RESAMPLES + 1)
  const { interval } = difference
  const shown = interval !== null && (interval.low > 0 || interval.high < 0)
  return {
    n: both.length,
    alone,
    difference,
    chance,
    verdict: !shown ? 'no difference shown' : difference.mean > 0 ? 'higher' : 'lower',
  }
}

export type Two = Readonly<{
  base: Summary
  candidate: Summary
  difference: Readonly<{ mean: number; interval: Summary['interval'] }>
  chance: number
  verdict: Paired['verdict']
}>

const SPLITS_COUNTED = 200_000

const waysOf = (n: number, k: number): number => {
  let ways = 1
  for (let at = 1; at <= k; at += 1) ways = (ways * (n - k + at)) / at
  return Math.round(ways)
}

function splitsApart(
  pooled: readonly number[],
  size: number,
  observed: number,
  seed: number,
): readonly [number, number] {
  const total = pooled.reduce((sum, value) => sum + value, 0)
  const rest = pooled.length - size
  const apart = (taken: number): boolean =>
    Math.abs((total - taken) / rest - taken / size) >= observed - 1e-12
  if (waysOf(pooled.length, size) <= SPLITS_COUNTED) {
    const picked = Array.from({ length: size }, (_, at) => at)
    let [asFar, ways] = [0, 0]
    for (;;) {
      ways += 1
      if (apart(picked.reduce((sum, at) => sum + (pooled[at] as number), 0))) asFar += 1
      let moved = size - 1
      while (moved >= 0 && picked[moved] === pooled.length - size + moved) moved -= 1
      if (moved < 0) return [asFar, ways]
      picked[moved] = (picked[moved] as number) + 1
      for (let at = moved + 1; at < size; at += 1) picked[at] = (picked[at - 1] as number) + 1
    }
  }
  const next = seeded(seed ^ 0x5bd1e995)
  let asFar = 1
  for (let draw = 0; draw < RESAMPLES; draw += 1) {
    const order = [...pooled]
    for (let at = order.length - 1; at > 0; at -= 1) {
      const other = next() % (at + 1)
      ;[order[at], order[other]] = [order[other] as number, order[at] as number]
    }
    if (apart(order.slice(0, size).reduce((sum, value) => sum + value, 0))) asFar += 1
  }
  return [asFar, RESAMPLES + 1]
}

/** Two handfuls that share no unit: candidate less base with the interval of Welch, and the share of the ways to split the pooled values that set the means as far apart. */
export function twoOf(base: readonly number[], candidate: readonly number[], seed = 1): Two {
  const [from, to] = [fewOf(base), fewOf(candidate)]
  const mean = to.mean - from.mean
  const [a, b] = [from.deviation ** 2 / from.n, to.deviation ** 2 / to.n]
  const error = Math.sqrt(a + b)
  const welch = (): number => (a + b) ** 2 / (a ** 2 / (from.n - 1) + b ** 2 / (to.n - 1))
  const half = (): number => (error === 0 ? 0 : studentBound(Math.max(1, welch())) * error)
  const interval = from.n < 2 || to.n < 2 ? null : { low: mean - half(), high: mean + half() }
  const [asFar, ways] = splitsApart([...base, ...candidate], base.length, Math.abs(mean), seed)
  const shown = interval !== null && (interval.low > 0 || interval.high < 0)
  return {
    base: from,
    candidate: to,
    difference: { mean, interval },
    chance: asFar / ways,
    verdict: !shown ? 'no difference shown' : mean > 0 ? 'higher' : 'lower',
  }
}

type Reading = Readonly<{ name: string; kind: string; value: number }>
const QUANTITY: Readonly<
  Record<string, keyof Omit<SessionCounts, 'name' | 'requests'> | 'tokens'>
> = {
  'tokens of the request': 'tokens',
  'cache read': 'read',
  'cache lost for a reason given': 'lost',
  'cache lost as expired': 'lost',
  'cache lost to the upstream': 'lost',
  'cache lost for no reason given': 'lost',
}

/** The sessions of a result of the suite, from its readings: one for each scenario, its requests summed. */
export function sessionsOf(readings: readonly Reading[]): readonly SessionCounts[] {
  const sessions = new Map<
    string,
    { requests: number; read: number; lost: number; unexplained: number }
  >()
  for (const reading of readings) {
    const found = /^(.*?), (.*), ((?:[a-z]+ )?request \d+)$/u.exec(reading.name)
    const quantity = found === null ? undefined : QUANTITY[found[1] as string]
    if (found === null || quantity === undefined) continue
    const name = found[2] as string
    const held = sessions.get(name) ?? { requests: 0, read: 0, lost: 0, unexplained: 0 }
    if (quantity === 'tokens') held.requests += 1
    else held[quantity] += reading.value
    if (found[1] === 'cache lost for no reason given') held.unexplained += reading.value
    sessions.set(name, held)
  }
  return [...sessions].map(([name, held]) => ({ name, ...held }))
}
