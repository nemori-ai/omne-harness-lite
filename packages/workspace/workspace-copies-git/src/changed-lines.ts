import type { ChangedLines, ChangeSide } from '@omne-harness/workspace-contract'
import type { LineSpan } from '@omne-harness/line-changes'

/** What one side did to some lines of the base, as `git diff -U0` tells it. */
export type Hunk = Readonly<{ base: LineSpan; side: LineSpan }>

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u

/** Git counts the lines from one, and names the line before a place that holds none. */
const spanOf = (line: string | undefined, many: string | undefined): LineSpan => {
  const count = many === undefined ? 1 : Number(many)
  return { start: Number(line) - (count === 0 ? 0 : 1), count }
}

export const hunksOf = (diff: string): readonly Hunk[] =>
  // By the line feed alone: a carriage return within a line of the content starts no line of the diff.
  diff.split('\n').flatMap(line => {
    const [, base, bases, side, sides] = HUNK.exec(line) ?? []
    return base === undefined ? [] : [{ base: spanOf(base, bases), side: spanOf(side, sides) }]
  })

const endOf = ({ start, count }: LineSpan) => start + count

/** The lines of a content, each with its end, by the bytes. */
export function linesOf(content: Uint8Array): readonly Uint8Array[] {
  const lines: Uint8Array[] = []
  for (let start = 0; start < content.length;) {
    const end = content.indexOf(0x0a, start)
    const next = end < 0 ? content.length : end + 1
    lines.push(content.subarray(start, next))
    start = next
  }
  return lines
}

export const textAt = (lines: readonly Uint8Array[], span: LineSpan): Buffer =>
  Buffer.concat(lines.slice(span.start, endOf(span)))

type Side = Readonly<{ hunks: readonly Hunk[]; lines: readonly Uint8Array[] }>

/** One stretch of the base that somebody changed, up to the next one with an untouched line before it. */
export type Stretch = ChangedLines & Readonly<{ by: ChangeSide | 'neither' }>

type Grown = Readonly<Record<'left' | 'right', number>>
type Joined = Readonly<{ base: LineSpan; by: ChangeSide; grown: Grown }>

function joinedOf(left: readonly Hunk[], right: readonly Hunk[]): readonly Joined[] {
  const all = [
    ...left.map(hunk => ({ ...hunk, by: 'left' as const })),
    ...right.map(hunk => ({ ...hunk, by: 'right' as const })),
  ].sort((a, b) => a.base.start - b.base.start || endOf(a.base) - endOf(b.base))
  const joined: Joined[] = []
  for (const { base, side, by } of all) {
    const last = joined.at(-1)
    const isApart = last === undefined || endOf(last.base) < base.start
    const {
      base: from,
      by: before,
      grown,
    } = isApart ? { base, by, grown: { left: 0, right: 0 } } : last
    if (!isApart) joined.pop()
    joined.push({
      base: { start: from.start, count: Math.max(endOf(from), endOf(base)) - from.start },
      by: before === by ? by : 'both',
      grown: { ...grown, [by]: grown[by] + side.count - base.count },
    })
  }
  return joined
}

/** Joins the changes of both sides into stretches, as git does: lines next to each other are one place. */
export function stretchesOf(left: Side, right: Side): readonly Stretch[] {
  const before = { left: 0, right: 0 }
  return joinedOf(left.hunks, right.hunks).map(({ base, by, grown }) => {
    const spanIn = (side: 'left' | 'right') => {
      const span = { start: base.start + before[side], count: base.count + grown[side] }
      before[side] += grown[side]
      return span
    }
    const lines = { base, left: spanIn('left'), right: spanIn('right') }
    const isOneChange =
      by !== 'both' || textAt(left.lines, lines.left).equals(textAt(right.lines, lines.right))
    return { ...lines, by: isOneChange ? by : 'neither' }
  })
}
