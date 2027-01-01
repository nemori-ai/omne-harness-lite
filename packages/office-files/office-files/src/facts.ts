export type CellFact = Readonly<{
  /** What was written into it: a value, or a formula with its blanks taken out. */
  content: string
  hasFormula: boolean
  /** The value the file keeps beside a formula. */
  stored: string | undefined
  looks: string
}>
/** Anything but a cell: what it is, where, and all it says in one way of writing it. */
export type Thing = Readonly<{ at: string; what: string; said: string }>
export type SheetFacts = Readonly<{ name: string; cells: ReadonlyMap<string, CellFact> }>
export type WorkbookFacts = Readonly<{ sheets: readonly SheetFacts[]; things: readonly Thing[] }>

const TIMES_APART = 2e-8
/** Whether two cells hold the same: a number as it counts, a time to the thousandth of a second. */
export function isSameContent(one: string, other: string): boolean {
  if (one === other) return true
  const [kind, otherKind] = [one.slice(0, 2), other.slice(0, 2)]
  if (!['n:', 'd:'].includes(kind) || !['n:', 'd:'].includes(otherKind)) return false
  const [a, b] = [Number(one.slice(2)), Number(other.slice(2))]
  const apart = Math.max(Math.abs(a) * 1e-14, kind === 'd:' ? TIMES_APART : 0)
  return Math.abs(a - b) <= apart
}
