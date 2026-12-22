export type Interval = Readonly<{ low: number; high: number }>

/** The Wilson score interval of `hits` in `n`, at 95%. */
export function wilson(hits: number, n: number, z = 1.959964): Interval {
  if (n === 0) return { low: 0, high: 1 }
  const share = hits / n
  const under = 1 + (z * z) / n
  const centre = share + (z * z) / (2 * n)
  const spread = z * Math.sqrt((share * (1 - share)) / n + (z * z) / (4 * n * n))
  return {
    low: Math.max(0, (centre - spread) / under),
    high: Math.min(1, (centre + spread) / under),
  }
}

/** The highest rate that still leaves no event in `n` tries a 5% chance. */
export const zeroSeenUpper = (n: number): number => (n === 0 ? 1 : 1 - 0.05 ** (1 / n))

/** Numbers in [0, 1) from a seed: the same seed gives the same draws. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export type Grouped = Readonly<{ group: string; value: number }>

/** Means of the rows, drawing whole groups with replacement, in ascending order. */
export function clusteredDraws(
  rows: readonly Grouped[],
  { draws = 4000, seed = 20261223 }: Readonly<{ draws?: number; seed?: number }> = {},
): readonly number[] {
  if (rows.length === 0) throw new Error('no rows to draw from')
  const groups = [...Map.groupBy(rows, row => row.group).values()].map(own => ({
    sum: own.reduce((total, row) => total + row.value, 0),
    count: own.length,
  }))
  const random = seeded(seed)
  return Array.from({ length: draws }, () => {
    let sum = 0
    let count = 0
    for (let pick = 0; pick < groups.length; pick += 1) {
      const drawn = groups[Math.floor(random() * groups.length)]!
      sum += drawn.sum
      count += drawn.count
    }
    return sum / count
  }).toSorted((left, right) => left - right)
}

export function middle(draws: readonly number[], level: number): Interval {
  const edge = (1 - level) / 2
  return {
    low: draws[Math.floor(edge * draws.length)]!,
    high: draws[Math.ceil((1 - edge) * draws.length) - 1]!,
  }
}

/** How surprising the draws make "no difference", two-sided. Never 0: that would claim more than the draws can show. */
export function doubt(draws: readonly number[]): number {
  const atMost = draws.filter(mean => mean <= 0).length
  const atLeast = draws.filter(mean => mean >= 0).length
  return Math.min(1, Math.max(1, 2 * Math.min(atMost, atLeast)) / draws.length)
}

/** Holm's correction: what each doubt becomes when all of them are read at once. */
export function holm(doubts: readonly number[]): readonly number[] {
  const order = doubts.map((_, at) => at).toSorted((left, right) => doubts[left]! - doubts[right]!)
  const corrected = [...doubts]
  let floor = 0
  order.forEach((at, rank) => {
    floor = Math.max(floor, Math.min(1, doubts[at]! * (doubts.length - rank)))
    corrected[at] = floor
  })
  return corrected
}
