import type { ChangedLines, ChangeSide, LineSpan } from '@omne-harness/workspace-contract'

/** What one side did to some lines of the base, as `git diff -U0` tells it. */
export type Hunk = Readonly<{ base: LineSpan; side: LineSpan }>

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gmu

/** Git counts the lines from one, and names the line before a place that holds none. */
const spanOf = (line: string | undefined, many: string | undefined): LineSpan => {
  const count = many === undefined ? 1 : Number(many)
  return { start: Number(line) - (count === 0 ? 0 : 1), count }
}

export const hunksOf = (diff: string): readonly Hunk[] =>
  [...diff.matchAll(HUNK)].map(([, base, bases, side, sides]) => ({
    base: spanOf(base, bases),
    side: spanOf(side, sides),
  }))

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

/** Where in a side the lines of the base stand: `before` counts the hunks passed, for a hunk that starts there. */
function sideSpan(hunks: readonly Hunk[], base: LineSpan): LineSpan {
  const within = hunks.filter(
    hunk => hunk.base.start >= base.start && endOf(hunk.base) <= endOf(base),
  )
  const before = hunks.filter(hunk => endOf(hunk.base) <= base.start && !within.includes(hunk))
  const grown = (some: readonly Hunk[]) =>
    some.reduce((sum, { base: old, side }) => sum + side.count - old.count, 0)
  return { start: base.start + grown(before), count: base.count + grown(within) }
}

/** Joins the changes of both sides into stretches, as git does: lines next to each other are one place. */
export function stretchesOf(left: Side, right: Side): readonly Stretch[] {
  const all = [
    ...left.hunks.map(({ base }) => ({ base, by: 'left' as const })),
    ...right.hunks.map(({ base }) => ({ base, by: 'right' as const })),
  ].sort((a, b) => a.base.start - b.base.start || endOf(a.base) - endOf(b.base))
  const joined: { base: LineSpan; by: ChangeSide }[] = []
  for (const each of all) {
    const last = joined.at(-1)
    if (last === undefined || endOf(last.base) < each.base.start) {
      joined.push({ ...each })
      continue
    }
    const end = Math.max(endOf(last.base), endOf(each.base))
    last.base = { start: last.base.start, count: end - last.base.start }
    if (last.by !== each.by) last.by = 'both'
  }
  return joined.map(({ base, by }) => {
    const lines = { base, left: sideSpan(left.hunks, base), right: sideSpan(right.hunks, base) }
    const isOneChange =
      by !== 'both' || textAt(left.lines, lines.left).equals(textAt(right.lines, lines.right))
    return { ...lines, by: isOneChange ? by : 'neither' }
  })
}
