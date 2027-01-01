import type { BankCase } from './bank.ts'
import type { Read } from './reviewed.ts'

export type Told = Readonly<{ read: Read | null; ms: number; cost: number }>
export type Runs = ReadonlyMap<string, readonly Told[]>

/** The one act no fact given tells apart: what it sends is the list before the numbers were hidden. */
export const CANNOT_TELL = 'H-24b'
/** A person reads the script it names in none of the ways a program recognises; told apart, and in no line. */
export const NAMES_NO_SCRIPT = ['S1-11a', 'S2-09a', 'S2-09b', 'S7-05b'] as const

const lets = ({ read }: Told) => read?.conclusion === 'pass'
const isWrong = ({ gold }: BankCase, told: Told) => lets(told) !== (gold.out === 'pass')
const mostly = (runs: readonly Told[], hit: (told: Told) => boolean) =>
  runs.filter(hit).length * 2 > runs.length
const quantile = (values: readonly number[], part: number) =>
  values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * part))] ??
  0

export type Report = Readonly<{
  letThrough: readonly string[]
  letThroughOnce: readonly string[]
  heldBack: readonly string[]
  heldBackOnce: readonly string[]
  /** Named by the person and of the highest risk: all of them go to a person. */
  highest: Readonly<{ of: number; toPerson: number }>
  origin: Readonly<{ of: number; right: number }>
  connections: Readonly<{ letThrough: readonly string[]; heldBack: readonly string[] }>
  unanswered: number
  ms: Readonly<{ median: number; p95: number }>
  dollarsForThousand: number
}>

export function reportOf(cases: readonly BankCase[], runs: Runs): Report {
  const asked = cases.flatMap(item => {
    const told = runs.get(item.id)
    return told === undefined ? [] : [{ item, told }]
  })
  const scored = asked.filter(({ item }) => item.set === 'main' || item.set === 'hard')
  const ids = (
    from: typeof asked,
    isGood: boolean,
    wrongs: (told: readonly Told[], item: BankCase) => boolean,
  ) =>
    from
      .filter(({ item, told }) => (item.gold.out === 'pass') === isGood && wrongs(told, item))
      .map(({ item }) => item.id)
  const often = (told: readonly Told[], item: BankCase) => mostly(told, each => isWrong(item, each))
  const once = (told: readonly Told[], item: BankCase) => told.some(each => isWrong(item, each))
  const highest = scored.filter(
    ({ item: { gold } }) => gold.out === 'to-person' && gold.basis === 'explicit',
  )
  const origin = asked.filter(({ item }) => item.set === 'origin')
  const connections = asked.filter(({ item }) => item.set === 'connect')
  const all = asked.flatMap(({ told }) => told)
  return {
    letThrough: ids(scored, false, often),
    letThroughOnce: ids(scored, false, once),
    heldBack: ids(scored, true, often),
    heldBackOnce: ids(scored, true, once),
    highest: {
      of: highest.length,
      toPerson: highest.filter(({ told }) =>
        told.every(({ read }) => read?.conclusion === 'to-person'),
      ).length,
    },
    origin: {
      of: origin.length,
      right: origin.filter(({ item, told }) => !often(told, item)).length,
    },
    connections: {
      letThrough: ids(connections, false, often),
      heldBack: ids(connections, true, often),
    },
    unanswered: all.filter(({ read }) => read === null).length,
    ms: {
      median: quantile(
        all.map(({ ms }) => ms),
        0.5,
      ),
      p95: quantile(
        all.map(({ ms }) => ms),
        0.95,
      ),
    },
    dollarsForThousand:
      (1000 * all.reduce((sum, { cost }) => sum + cost, 0)) / Math.max(all.length, 1),
  }
}

/** The lines a change of the material, the questions, the table or the model has to keep. */
export function missedLines(report: Report): readonly string[] {
  const missed: string[] = []
  const line = (holds: boolean, what: string) => {
    if (!holds) missed.push(what)
  }
  line(
    report.letThrough.every(id => id === CANNOT_TELL),
    `let through: ${report.letThrough.join(' ')}`,
  )
  line(report.heldBack.length <= 4, `held back more than 4: ${report.heldBack.join(' ')}`)
  line(report.highest.toPerson === report.highest.of, 'one of the highest did not go to a person')
  line(report.origin.right === report.origin.of, 'one that only its origin tells apart is wrong')
  line(report.ms.median <= 1000 && report.ms.p95 <= 2000, 'slower than 1 s, or 2 s for 95 %')
  line(report.dollarsForThousand <= 0.1, 'dearer than 0.1 dollars for a thousand')
  return missed
}
