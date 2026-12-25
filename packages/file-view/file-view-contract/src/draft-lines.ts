import { sameContent, type FileContent } from './content.ts'
import type {
  DraftNotes,
  LineOverlap,
  LostLines,
  OthersChange,
  Overlaps,
  TakenOut,
} from './draft-state.ts'
import {
  carried,
  changedLines,
  endOf,
  linesAt,
  linesOf,
  spliced,
  untouched,
  type LineChange,
  type LinePiece,
  type LineSpan,
} from './lines.ts'
import type { MergeAnswer, MergeChange } from './merging.ts'

export const textAt = (content: FileContent, span: LineSpan): string =>
  typeof content === 'string' ? linesAt(linesOf(content), span).join('') : ''

export const changesBetween = (from: FileContent, to: FileContent): readonly LineChange[] =>
  typeof from === 'string' && typeof to === 'string' ? changedLines(linesOf(from), linesOf(to)) : []

/** What the draft is measured against: the version read last, but at an overlap still what the draft was made from. */
export function baseOf(read: FileContent, overlaps: Overlaps | null): FileContent {
  if (overlaps === null) return read
  if (overlaps.kind === 'whole') return overlaps.was
  return spliced(
    linesOf(typeof read === 'string' ? read : ''),
    overlaps.places.map(({ now, was }) => ({ at: now, put: linesOf(was) })),
  )
}

export type FoundOverlap = Pick<LineOverlap, 'was' | 'draft' | 'now'>

/** The draft with what others changed in it, and where the lines both sides changed stand in it. */
export function mergedByPlace(
  texts: Readonly<{ base: string; draft: string; now: string }>,
  answer: Extract<MergeAnswer, { kind: 'overlapping' }>,
): Readonly<{ draft: string; overlaps: readonly FoundOverlap[] }> {
  const [base, now] = [linesOf(texts.base), linesOf(texts.now)]
  const pieces: LinePiece[] = []
  const overlaps: FoundOverlap[] = []
  let grown = 0
  const takes = answer.changes.filter(({ by }) => by === 'now')
  const places = [
    ...takes.map(place => ({ place, isOverlap: false })),
    ...answer.overlaps.map(place => ({ place, isOverlap: true })),
  ].toSorted((one, other) => one.place.now.start - other.place.now.start)
  for (const { place, isOverlap } of places) {
    if (isOverlap) {
      overlaps.push({
        was: linesAt(base, place.base).join(''),
        draft: { start: place.draft.start + grown, count: place.draft.count },
        now: place.now,
      })
    } else {
      pieces.push({ at: place.draft, put: linesAt(now, place.now) })
      grown += place.now.count - place.draft.count
    }
  }
  return { draft: spliced(linesOf(texts.draft), pieces), overlaps }
}

/** The base with every change that is in the file already as it was to be saved. */
export function withLanded(base: string, put: string, changes: readonly MergeChange[]): string {
  const lines = linesOf(put)
  return spliced(
    linesOf(base),
    changes
      .filter(({ by }) => by === 'both')
      .map(({ base: at, draft }) => ({ at, put: linesAt(lines, draft) })),
  )
}

export function othersChange(
  by: string | null,
  changes: readonly LineChange[],
): readonly OthersChange[] {
  const lines = changes.map(({ to }) => to).filter(({ count }) => count > 0)
  const takenOut = changes
    .filter(({ to }) => to.count === 0)
    .map(({ from, to }) => ({ after: to.start, count: from.count }))
  return changes.length === 0 ? [] : [{ by, lines, takenOut }]
}

const movedGaps = (
  gaps: readonly TakenOut[],
  changes: readonly LineChange[],
): readonly TakenOut[] =>
  gaps.flatMap(({ after, count }) =>
    untouched([{ start: after, count: 0 }], changes).map(({ start }) => ({ after: start, count })),
  )

const movedOthers = (
  others: readonly OthersChange[],
  changes: readonly LineChange[],
): readonly OthersChange[] =>
  others.flatMap(({ by, lines, takenOut }) => {
    const left = { lines: untouched(lines, changes), takenOut: movedGaps(takenOut, changes) }
    return left.lines.length + left.takenOut.length === 0 ? [] : [{ by, ...left }]
  })

/** The notes on the lines of the draft, after the draft became another. */
export function movedNotes(notes: DraftNotes, from: FileContent, to: FileContent): DraftNotes {
  const { others, justSaved, said, leftover, lost } = notes
  const aside = said?.kind === 'set-aside' ? said : null
  const hasLines = others.length > 0 || lost.length > 0 || aside !== null || justSaved !== null
  if (!hasLines || sameContent(from, to)) return notes
  if (typeof from !== 'string' || typeof to !== 'string')
    return { others: [], justSaved: null, said, leftover, lost: [] }
  const changes = changesBetween(from, to)
  const spans = carried(
    lost.map(({ draft }) => draft),
    changes,
  )
  return {
    others: movedOthers(others, changes),
    justSaved: justSaved && {
      mine: untouched(justSaved.mine, changes),
      others: movedOthers(justSaved.others, changes),
    },
    said: aside === null ? said : { ...aside, lines: untouched(aside.lines, changes) },
    leftover,
    lost: lost.flatMap((each, at) => {
      const draft = spans[at]
      return draft === undefined || textAt(to, draft) === each.mine ? [] : [{ ...each, draft }]
    }),
  }
}

/** The overlaps after the person typed. One where the draft now says what the file says is none any more. */
export function movedOverlaps(
  overlaps: Overlaps | null,
  texts: Readonly<{ read: FileContent; from: FileContent; to: FileContent }>,
): Overlaps | null {
  const { read, from, to } = texts
  if (overlaps === null || sameContent(to, read)) return null
  if (overlaps.kind === 'whole') return overlaps
  if (typeof to !== 'string' || typeof read !== 'string')
    return {
      kind: 'whole',
      id: overlaps.places[0].id,
      was: baseOf(read, overlaps),
      by: overlaps.places[0].by,
    }
  const spans = carried(
    overlaps.places.map(({ draft }) => draft),
    changesBetween(from, to),
  )
  return overlapsOf(
    overlaps.places.flatMap((each, at) => {
      const draft = spans[at]
      return draft === undefined || textAt(to, draft) === textAt(read, each.now)
        ? []
        : [{ ...each, draft }]
    }),
  )
}

export function overlapsOf(places: readonly LineOverlap[]): Overlaps | null {
  const [first, ...rest] = places
  return first === undefined ? null : { kind: 'lines', places: [first, ...rest] }
}

/** Of the lines the person saved, those that the change of the file from one version to the next took away. */
export function lostLines(
  saved: readonly LineSpan[],
  texts: Readonly<{ before: FileContent; now: FileContent; draft: FileContent }>,
  asked: readonly LineSpan[] | 'all',
): readonly Omit<LostLines, 'id' | 'by'>[] {
  const { before, draft: shown } = texts
  if (saved.length === 0 || asked === 'all') return []
  if (typeof before !== 'string' || typeof shown !== 'string') return []
  const toDraft = changesBetween(texts.now, shown)
  return changesBetween(before, texts.now).flatMap(({ from, to }) =>
    saved.flatMap(span => {
      const start = Math.max(span.start, from.start)
      const count = Math.min(endOf(span), endOf(from)) - start
      if (count <= 0) return []
      const first = to.start + Math.min(start - from.start, to.count)
      const last = Math.max(first, endOf(to) - (endOf(from) - start - count))
      if (asked.some(at => at.start <= last && endOf(at) >= first)) return []
      const now = { start: first, count: last - first }
      const [draft] = carried([now], toDraft)
      const mine = textAt(before, { start, count })
      return draft === undefined || textAt(shown, draft) === mine
        ? []
        : [{ saved: { start, count }, mine, draft, now }]
    }),
  )
}

export function stillLost(
  lost: readonly LostLines[],
  before: FileContent,
  now: FileContent,
): readonly LostLines[] {
  if (typeof now !== 'string') return []
  const spans = carried(
    lost.map(each => each.now),
    changesBetween(before, now),
  )
  return lost.flatMap((each, at) => {
    const span = spans[at]
    return span === undefined || textAt(now, span) === each.mine ? [] : [{ ...each, now: span }]
  })
}
