import { changedLines, linesOf } from '@omne-harness/line-changes'

export type LineRange = Readonly<{ from: number; to: number }>

/** Where lines of the text on show stand in the one its source keeps, both counted from 1. What was typed and is not
 * kept stands where what it took the place of does; put in between, it stands at the line before it. */
export function storedLines(
  stored: string,
  shown: string,
  lines: LineRange,
): Readonly<{ lines: LineRange; isDrafted: boolean }> {
  if (stored === shown) return { lines, isDrafted: false }
  const places = changedLines(linesOf(stored), linesOf(shown))
  const isIn = (line: number, { start, count }: { start: number; count: number }): boolean =>
    line > start && line <= start + count
  const at = (line: number, end: 'from' | 'to'): number => {
    const within = places.find(({ after }) => isIn(line, after))
    if (within !== undefined) {
      const { start, count } = within.before
      return Math.max(1, end === 'from' && count > 0 ? start + 1 : start + count)
    }
    const passed = places.findLast(({ after }) => after.start + after.count < line)
    if (passed === undefined) return line
    const { before, after } = passed
    return line - (after.start + after.count) + before.start + before.count
  }
  const from = at(lines.from, 'from')
  return {
    lines: { from, to: Math.max(from, at(lines.to, 'to')) },
    isDrafted: places.some(({ after: { start, count } }) =>
      count === 0
        ? lines.from <= start && start < lines.to
        : lines.from <= start + count && lines.to > start,
    ),
  }
}
