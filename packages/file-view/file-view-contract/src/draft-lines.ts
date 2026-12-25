import { changedLines, linesOf, type ChangedPlace, type LineSpan } from '@omne-harness/line-changes'
import { sameContent, type FileContent } from './content.ts'
import type {
  DraftNotes,
  LineOverlap,
  FileDraft,
  LostLines,
  OthersChange,
  OthersStep,
  Overlaps,
  SavedTakenOut,
  TakenOut,
} from './draft-state.ts'
import { carried, endOf, linesAt, spliced, untouched, type LinePiece } from './lines.ts'
import type { MergeAnswer, MergeChange } from './merging.ts'

export const textAt = (content: FileContent, span: LineSpan): string =>
  typeof content === 'string' ? linesAt(linesOf(content), span).join('') : ''

export const changesBetween = (from: FileContent, to: FileContent): readonly ChangedPlace[] =>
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

type LastSave = Pick<FileDraft, 'savedLines' | 'savedTakenOut'>

export function lastSave(before: FileContent, put: FileContent): LastSave {
  const changes = changesBetween(before, put)
  return {
    savedLines: changes.map(({ after }) => after).filter(({ count }) => count > 0),
    savedTakenOut: changes
      .filter(place => place.before.count > 0)
      .map(place => ({ was: textAt(before, place.before), at: place.after })),
  }
}

export function movedSave(save: LastSave, from: FileContent, to: FileContent): LastSave {
  const changes = changesBetween(from, to)
  const places = carried(
    save.savedTakenOut.map(({ at }) => at),
    changes,
  )
  return {
    savedLines: untouched(save.savedLines, changes),
    savedTakenOut: save.savedTakenOut.map((each, at) => ({ ...each, at: places[at] ?? each.at })),
  }
}

function cameBack(
  { was, at }: SavedTakenOut,
  changes: readonly ChangedPlace[],
  now: FileContent,
): readonly LineSpan[] {
  const gone = linesOf(was)
  const there = changes.filter(
    ({ before }) => before.start <= endOf(at) && endOf(before) >= at.start,
  )
  return there.flatMap(({ after }) => {
    const put = linesOf(textAt(now, after))
    const same = untouched([{ start: 0, count: gone.length }], changedLines(gone, put))
    const isAll = same.reduce((sum, { count }) => sum + count, 0) === gone.length
    return same
      .filter(span => isAll || linesAt(put, span).some(line => line.trim() !== ''))
      .map(({ start, count }) => ({ start: after.start + start, count }))
  })
}

export const withStep = (
  steps: readonly OthersStep[],
  { from, to }: OthersStep,
): readonly OthersStep[] => {
  const at = steps.findIndex(each => each.to !== null && sameContent(each.to, from))
  return at === -1
    ? [...steps, { from, to }]
    : steps.with(at, { from: steps[at]?.from ?? from, to })
}

function hasStep(content: FileContent, { from, to }: OthersStep): boolean {
  if (to === null) return false
  if (sameContent(from, to)) return true
  if (typeof content !== 'string' || typeof from !== 'string' || typeof to !== 'string')
    return false
  const own = changesBetween(to, content)
  return changesBetween(from, to).every(change => {
    const left = untouched([change.after], own).reduce((sum, { count }) => sum + count, 0)
    const was = { was: textAt(from, change.before), at: change.after }
    return left === change.after.count && cameBack(was, own, content).length === 0
  })
}

export const hasAllOfOthers = (content: FileContent, steps: readonly OthersStep[]): boolean =>
  steps.some(({ from, to }) => to === null || !sameContent(from, to)) &&
  steps.every(step => hasStep(content, step))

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
  changes: readonly ChangedPlace[],
): readonly OthersChange[] {
  const lines = changes.map(({ after }) => after).filter(({ count }) => count > 0)
  const takenOut = changes
    .filter(({ after }) => after.count === 0)
    .map(({ before, after }) => ({ after: after.start, count: before.count }))
  return changes.length === 0 ? [] : [{ by, lines, takenOut }]
}

const movedGaps = (
  gaps: readonly TakenOut[],
  changes: readonly ChangedPlace[],
): readonly TakenOut[] =>
  gaps.flatMap(({ after, count }) =>
    untouched([{ start: after, count: 0 }], changes).map(({ start }) => ({ after: start, count })),
  )

const movedOthers = (
  others: readonly OthersChange[],
  changes: readonly ChangedPlace[],
): readonly OthersChange[] =>
  others.flatMap(({ by, lines, takenOut }) => {
    const left = { lines: untouched(lines, changes), takenOut: movedGaps(takenOut, changes) }
    return left.lines.length + left.takenOut.length === 0 ? [] : [{ by, ...left }]
  })

/** The notes on the lines of the draft, after the draft became another. */
export function movedNotes(notes: DraftNotes, from: FileContent, to: FileContent): DraftNotes {
  const { others, justSaved, said, leftovers, lost } = notes
  const aside = said?.kind === 'set-aside' ? said : null
  const hasLines = others.length > 0 || lost.length > 0 || aside !== null || justSaved !== null
  if (!hasLines || sameContent(from, to)) return notes
  if (typeof from !== 'string' || typeof to !== 'string')
    return { others: [], justSaved: null, said, leftovers, lost: [] }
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
    leftovers,
    lost: lost.flatMap((each, at) => {
      if (each.kind === 'back')
        return untouched([each.draft], changes).map(draft => ({ ...each, draft }))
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

type Lost = Omit<LostLines, 'id' | 'by'>

/** Of what the person saved, that which the change of the file from one version to the next undid. */
export function lostLines(
  { savedLines, savedTakenOut }: LastSave,
  texts: Readonly<{ before: FileContent; now: FileContent; draft: FileContent }>,
  asked: readonly LineSpan[] | 'all',
): readonly Lost[] {
  const { before, draft: shown } = texts
  if (savedLines.length + savedTakenOut.length === 0 || asked === 'all') return []
  if (typeof before !== 'string' || typeof shown !== 'string') return []
  const [changes, toDraft] = [changesBetween(before, texts.now), changesBetween(texts.now, shown)]
  const isApart = ({ start, count }: LineSpan, from: readonly LineSpan[]): boolean =>
    !from.some(at => at.start <= start + count && endOf(at) >= start)
  const over = changes.flatMap(({ before: was, after }) =>
    savedLines.flatMap(span => {
      const start = Math.max(span.start, was.start)
      const count = Math.min(endOf(span), endOf(was)) - start
      if (count <= 0) return []
      const first = after.start + Math.min(start - was.start, after.count)
      const last = Math.max(first, endOf(after) - (endOf(was) - start - count))
      const now = { start: first, count: last - first }
      if (!isApart(now, asked)) return []
      const [draft] = carried([now], toDraft)
      const mine = textAt(before, { start, count })
      return draft === undefined || textAt(shown, draft) === mine
        ? []
        : [{ kind: 'over' as const, saved: { start, count }, mine, draft, now }]
    }),
  )
  const known = [...asked, ...over.map(({ now }) => now)]
  const back = savedTakenOut.flatMap(each =>
    cameBack(each, changes, texts.now)
      .filter(now => isApart(now, known))
      .flatMap(now =>
        untouched([now], toDraft).map(draft => ({
          kind: 'back' as const,
          saved: { start: each.at.start, count: 0 },
          mine: '',
          draft,
          now,
        })),
      ),
  )
  return [...over, ...back]
}

export function stillLost(
  lost: readonly LostLines[],
  before: FileContent,
  now: FileContent,
): readonly LostLines[] {
  if (typeof now !== 'string') return []
  const changes = changesBetween(before, now)
  const spans = carried(
    lost.map(each => each.now),
    changes,
  )
  return lost.flatMap((each, at) => {
    if (each.kind === 'back')
      return untouched([each.now], changes).map(left => ({ ...each, now: left }))
    const span = spans[at]
    return span === undefined || textAt(now, span) === each.mine ? [] : [{ ...each, now: span }]
  })
}
