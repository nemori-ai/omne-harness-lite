import {
  ownLines,
  shownContent,
  type FileContent,
  type FileDraft,
  type LineSpan,
} from '@omne-harness/file-view-contract'
import {
  changeBetween,
  drawnEdits,
  drawnText,
  lineOffsets,
  type Splice,
} from '../model/file-text.ts'
import type { CodeMarks, MarkedLines } from './code-marks.ts'
import type { TextPlace } from './code-editor.ts'

/** Text as well as it can be read: what is not UTF-8 is only looked at. */
export const readable = (content: FileContent): string =>
  typeof content === 'string' ? content : new TextDecoder().decode(content)

const editsBetween = (from: FileContent, to: FileContent): readonly Splice[] =>
  typeof from === 'string' && typeof to === 'string'
    ? drawnEdits(from, to)
    : [changeBetween(drawnText(readable(from)).text, drawnText(readable(to)).text)]

const drawnOf = (content: FileContent): string => drawnText(readable(content)).text

/** Draws the draft as it became. A place that did not show it as it was is set right as a whole. */
export function redraw(
  place: TextPlace,
  { from, to }: Readonly<{ from: FileContent; to: FileContent }>,
  isOwn: boolean,
): void {
  const text = place.text()
  const splices =
    text === drawnOf(from) ? editsBetween(from, to) : [changeBetween(text, drawnOf(to))]
  place.apply(splices, { isOwn })
}

export const linesIn = (text: string, { start, count }: LineSpan): string => {
  const lines = text.split('\n')
  return lines
    .slice(start, start + count)
    .map((line, at) => (start + at === lines.length - 1 ? line : `${line}\n`))
    .join('')
}

/** Which lines are the person's and which others changed, by where they stand in the editor. */
export function marksOf(state: FileDraft, open: number | null, card: HTMLElement): CodeMarks {
  const starts = lineOffsets(readable(shownContent(state)))
  const placed = ({ start, count }: LineSpan): MarkedLines => {
    const first = Math.min(start, starts.length - 1)
    const last = Math.min(start + Math.max(count, 1) - 1, starts.length - 1)
    return { first: starts[first] ?? 0, last: starts[last] ?? 0 }
  }
  const overlaps =
    state.kind === 'overlapping' && state.overlaps.kind === 'lines' ? state.overlaps.places : []
  const isApart = (span: LineSpan): boolean =>
    span.count > 0 &&
    overlaps.every(
      ({ draft }) =>
        span.start >= draft.start + draft.count || span.start + span.count <= draft.start,
    )
  const isBeside = (after: number): boolean =>
    overlaps.every(({ draft }) => after < draft.start || after > draft.start + draft.count)
  return {
    mine: ownLines(state).filter(isApart).map(placed),
    others: state.notes.others.flatMap(({ by, lines }) =>
      lines.filter(isApart).map(span => ({ ...placed(span), by })),
    ),
    takenOut: state.notes.others.flatMap(({ takenOut }) =>
      takenOut
        .filter(({ after }) => isBeside(after))
        .map(({ after }) => starts[Math.min(after, starts.length - 1)] ?? 0),
    ),
    overlaps: overlaps.map(({ id, by, draft }) => ({
      ...placed(draft),
      id,
      label: by === null ? '这里也被改了' : `${by} 也改了这里`,
      card: open === id ? card : null,
    })),
  }
}
