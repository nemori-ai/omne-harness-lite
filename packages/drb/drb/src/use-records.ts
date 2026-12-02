import type { RecordEntry } from '@omne-harness/drb-contract'

/** One `used` or `left` entry: who it is about and which DRB, in the order of the record. */
export type UseMark = Readonly<{ drb: string; consumer: string; used: boolean }>

/** The pairs whose last mark is `used`, in the order they were first marked: what the record holds to be in use. */
export function stillUsing(
  marks: Iterable<UseMark>,
): readonly Readonly<{ drb: string; consumer: string }>[] {
  const last = new Map<string, UseMark>()
  for (const mark of marks) {
    const key = JSON.stringify([mark.drb, mark.consumer])
    last.set(key, mark)
  }
  return [...last.values()]
    .filter(mark => mark.used)
    .map(({ drb, consumer }) => ({ drb, consumer }))
}

/** The `used` and `left` entries of a record as marks, the rest left out. */
export function marksOf(entries: readonly RecordEntry[]): readonly UseMark[] {
  return entries.flatMap(({ drb, what }) =>
    what.kind === 'used' || what.kind === 'left'
      ? [{ drb, consumer: what.consumer, used: what.kind === 'used' }]
      : [],
  )
}
