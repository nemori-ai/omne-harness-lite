import { changedLines, linesOf, type ChangedPlace, type LineSpan } from '@omne-harness/line-changes'
import type { FileContent } from '../content.ts'
import { endOf, linesAt, spliced } from '../lines.ts'
import type { MergeAnswer, MergeChange, MergePlace, MergeRequest } from '../merging.ts'

const linesIn = (content: FileContent) => linesOf(content as string)

const growth = (changes: readonly ChangedPlace[]) =>
  changes.reduce((sum, { before, after }) => sum + after.count - before.count, 0)

function across(changes: readonly ChangedPlace[], { start, count }: LineSpan): LineSpan {
  const end = start + count
  const above = changes.filter(({ before }) => endOf(before) < start)
  const within = changes.filter(({ before }) => before.start >= start && endOf(before) <= end)
  return { start: start + growth(above), count: count + growth(within) }
}

/** What a source does with three contents, as Git would: changes with no line between them are one. */
export function mergeByLines(request: MergeRequest): MergeAnswer {
  const [base, draft, now] = [linesIn(request.base), linesIn(request.draft), linesIn(request.now)]
  const [mine, theirs] = [changedLines(base, draft), changedLines(base, now)]
  const spans: { start: number; end: number }[] = []
  for (const { before } of [...mine, ...theirs].toSorted(
    (a, b) => a.before.start - b.before.start,
  )) {
    const last = spans.at(-1)
    if (last !== undefined && before.start <= last.end) last.end = Math.max(last.end, endOf(before))
    else spans.push({ start: before.start, end: endOf(before) })
  }
  const changes: MergeChange[] = []
  const overlaps: MergePlace[] = []
  for (const { start, end } of spans) {
    const at = { start, count: end - start }
    const place = { base: at, draft: across(mine, at), now: across(theirs, at) }
    const was = linesAt(base, at).join('')
    const ours = linesAt(draft, place.draft).join('')
    const other = linesAt(now, place.now).join('')
    if (ours === other) changes.push({ ...place, by: 'both' })
    else if (ours === was) changes.push({ ...place, by: 'now' })
    else if (other === was) changes.push({ ...place, by: 'draft' })
    else overlaps.push(place)
  }
  if (overlaps.length > 0) return { kind: 'overlapping', overlaps, changes }
  const pieces = changes.map(place => ({
    at: place.base,
    put: place.by === 'now' ? linesAt(now, place.now) : linesAt(draft, place.draft),
  }))
  return { kind: 'merged', content: spliced(base, pieces), changes }
}

/** An engine that settles an overlap without a word, for one side. */
export const settlingFor =
  (side: 'draft' | 'now') =>
  (request: MergeRequest): MergeAnswer => {
    const answer = mergeByLines(request)
    if (answer.kind !== 'overlapping') return answer
    const [base, draft, now] = [linesIn(request.base), linesIn(request.draft), linesIn(request.now)]
    const changes = [
      ...answer.changes,
      ...answer.overlaps.map(place => ({ ...place, by: side })),
    ].toSorted((one, other) => one.base.start - other.base.start)
    const pieces = changes.map(place => ({
      at: place.base,
      put: place.by === 'now' ? linesAt(now, place.now) : linesAt(draft, place.draft),
    }))
    return { kind: 'merged', content: spliced(base, pieces), changes }
  }
