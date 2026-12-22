import type { Link } from './chain.ts'
import { compare, type Compared, type Rule, type Scored } from './judge.ts'

/** What a perfect link would be worth: the same plan rerun with that link replaced by the right answer. */
export type Worth = Readonly<{ link: Link; gain: Compared }>

/** Ranks the replaced links by what each one gained. This order is where to work first. */
export function rankReplacements(
  base: readonly Scored[],
  replaced: Readonly<Partial<Record<Link, readonly Scored[]>>>,
  rule: Rule,
): readonly Worth[] {
  return (Object.entries(replaced) as [Link, readonly Scored[]][])
    .map(([link, rows]) => ({ link, gain: compare(base, rows, rule) }))
    .toSorted((left, right) => right.gain.difference - left.gain.difference)
}

export type Turn = Readonly<{ setting: number; reading: number }>
export type Slope =
  | Readonly<{ kind: 'moves'; perUnit: number }>
  /** The reading ignores the knob: either the knob does nothing or the instrument does not see it. */
  | Readonly<{ kind: 'dead' }>

/** How far a reading moves for one unit of a knob, between two settings on the same material. */
export function slopeOf(low: Turn, high: Turn): Slope {
  if (low.setting === high.setting) throw new Error('a knob needs two different settings')
  if (low.reading === high.reading) return { kind: 'dead' }
  return {
    kind: 'moves',
    perUnit: (high.reading - low.reading) / (high.setting - low.setting),
  }
}

/** The most a whole task can speed up when one of its parts takes no time at all. */
export function mostSpeedup(part: number, whole: number): number {
  if (!(part >= 0 && whole > 0 && part <= whole)) throw new Error('a part lies within its whole')
  return part === whole ? Infinity : whole / (whole - part)
}
