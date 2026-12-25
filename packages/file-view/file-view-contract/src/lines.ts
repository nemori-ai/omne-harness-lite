import type { ChangedPlace, LineSpan } from '@omne-harness/line-changes'

export type LinePiece = Readonly<{ at: LineSpan; put: readonly string[] }>

export const endOf = ({ start, count }: LineSpan): number => start + count

export const linesAt = (lines: readonly string[], span: LineSpan): readonly string[] =>
  lines.slice(span.start, endOf(span))

export function spliced(lines: readonly string[], pieces: readonly LinePiece[]): string {
  const parts: (readonly string[])[] = []
  let from = 0
  for (const { at, put } of pieces) {
    parts.push(lines.slice(from, at.start), put)
    from = endOf(at)
  }
  parts.push(lines.slice(from))
  const all = parts.flat()
  return all
    .map((line, at) => (at === all.length - 1 || line.endsWith('\n') ? line : `${line}\n`))
    .join('')
}

export function untouched(
  spans: readonly LineSpan[],
  changes: readonly ChangedPlace[],
): readonly LineSpan[] {
  return spans.flatMap(span => {
    const left: LineSpan[] = []
    const end = endOf(span)
    let from = span.start
    let grown = 0
    for (const { before: old, after } of changes) {
      if (old.start >= end) break
      if (old.start > from) left.push({ start: from + grown, count: old.start - from })
      if (span.count === 0 && old.start < from && endOf(old) > from) return []
      from = Math.max(from, endOf(old))
      grown = endOf(after) - endOf(old)
    }
    if (from < end || span.count === 0) left.push({ start: from + grown, count: end - from })
    return left
  })
}

/** Where each span stands afterwards: a change within a span grows or shrinks it, and of one that reaches out of it the
 * new lines stand outside. The spans come in order, and a change goes to the first that has it. */
export function carried(
  spans: readonly LineSpan[],
  changes: readonly ChangedPlace[],
): readonly LineSpan[] {
  const taken = new Set<ChangedPlace>()
  return spans.map(span => {
    let [start, end] = [span.start, endOf(span)]
    for (const change of changes) {
      const [from, until] = [change.before.start, endOf(change.before)]
      if (from >= span.start && until <= endOf(span) && !taken.has(change)) {
        taken.add(change)
        end = endOf(change.after) + endOf(span) - until
      } else if (until <= span.start) {
        start = endOf(change.after) + span.start - until
        end = start + span.count
      } else if (from < span.start) {
        start = endOf(change.after)
        end = start + Math.max(0, endOf(span) - until)
      } else if (from < endOf(span)) {
        end = change.after.start
      }
    }
    return { start, count: end - start }
  })
}
