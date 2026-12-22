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

/** The interval of the mean, drawing whole groups with replacement. */
export function clusteredMean(
  rows: readonly Grouped[],
  level: number,
  { draws = 4000, seed = 20261223 }: Readonly<{ draws?: number; seed?: number }> = {},
): Interval {
  if (rows.length === 0) throw new Error('no rows to draw from')
  const groups = [...Map.groupBy(rows, row => row.group).values()].map(own => ({
    sum: own.reduce((total, row) => total + row.value, 0),
    count: own.length,
  }))
  const random = seeded(seed)
  const means = Array.from({ length: draws }, () => {
    let sum = 0
    let count = 0
    for (let pick = 0; pick < groups.length; pick += 1) {
      const drawn = groups[Math.floor(random() * groups.length)]!
      sum += drawn.sum
      count += drawn.count
    }
    return sum / count
  }).toSorted((left, right) => left - right)
  const edge = (1 - level) / 2
  return {
    low: means[Math.floor(edge * draws)]!,
    high: means[Math.ceil((1 - edge) * draws) - 1]!,
  }
}
