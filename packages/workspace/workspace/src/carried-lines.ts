import type { LineChange, LineSpan } from '@omne-harness/line-changes'

const endOf = ({ start, count }: LineSpan): number => start + count

/** Where a place is after later changes of the same file. What they wrote over keeps no text of its own. */
function carriedBy(place: LineChange, later: readonly LineChange[]): LineChange {
  let [start, end] = [place.after.start, endOf(place.after)]
  let isWrittenOver = false
  let shift = 0
  for (const { before, after } of later) {
    const isAbove = endOf(before) <= place.after.start && !(before.count === 0 && after.count === 0)
    if (isAbove) {
      shift += after.count - before.count
      continue
    }
    if (before.start >= endOf(place.after)) break
    isWrittenOver = true
    start = Math.min(start, before.start)
    // From here on the end is counted after this change; what comes further down moves it no more.
    end = Math.max(end, endOf(before)) + after.count - before.count
  }
  return {
    before: place.before,
    after: { start: start + shift, count: Math.max(0, end - start) },
    text: isWrittenOver ? null : place.text,
  }
}

export const carriedLines = (
  places: readonly LineChange[],
  later: readonly (readonly LineChange[])[],
): readonly LineChange[] =>
  later.reduce<readonly LineChange[]>(
    (carried, step) => carried.map(place => carriedBy(place, step)),
    places,
  )
