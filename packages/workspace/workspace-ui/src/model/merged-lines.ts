import type { MergeRequest } from '@omne-harness/file-view-contract'
import type { LineSpan } from '@omne-harness/line-changes'

const BY = { left: 'draft', right: 'now', both: 'both' } as const
const linesOf = (text: string): readonly string[] => (text === '' ? [] : text.split(/(?<=\n)/u))

type Changed = Readonly<{
  base: LineSpan
  left: LineSpan
  right: LineSpan
  by: keyof typeof BY
}>
export const placeOf = ({ base, left, right }: Omit<Changed, 'by'>) => ({
  base,
  draft: left,
  now: right,
})
export const changeOf = (change: Changed) => ({ ...placeOf(change), by: BY[change.by] })

/** The contents put together: the service tells which side each place is from, not the whole text again. */
export function assembled(
  { base, draft, now }: Readonly<Record<keyof MergeRequest, string>>,
  changes: readonly Changed[],
): string {
  const [known, mine, theirs] = [linesOf(base), linesOf(draft), linesOf(now)]
  const parts: (readonly string[])[] = []
  let at = 0
  for (const { base: place, left, right, by } of changes) {
    const [side, from] = by === 'right' ? [theirs, right] : [mine, left]
    parts.push(known.slice(at, place.start), side.slice(from.start, from.start + from.count))
    at = place.start + place.count
  }
  return [...parts, known.slice(at)].flat().join('')
}
