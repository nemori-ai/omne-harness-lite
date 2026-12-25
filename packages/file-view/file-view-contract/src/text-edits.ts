import { changedLines, linesOf } from '@omne-harness/line-changes'
import { linesAt } from './lines.ts'

/** Both count from 0; `column` counts as a string does. The end of a line belongs to the line. */
export type TextPosition = Readonly<{ line: number; column: number }>

/** Positions are those of the text before any edit. */
export type TextEdit = Readonly<{ from: TextPosition; to: TextPosition; insert: string }>

/** Whether the place is within one character, or within the end of a line. */
function isWithin(text: string, at: number): boolean {
  if (at === 0 || at === text.length) return false
  const [before, after] = [text.charCodeAt(at - 1), text.charCodeAt(at)]
  return (
    (before >= 0xd800 && before < 0xdc00 && after >= 0xdc00 && after < 0xe000) ||
    (before === 0x0d && after === 0x0a)
  )
}

/** The edits that lead from one text to the other. They touch no character that stays, so what stands beside one
 * keeps its place: a caret, a selection, the line at the top. */
export function textEdits(before: string, after: string): readonly TextEdit[] {
  const [old, next] = [linesOf(before), linesOf(after)]
  return changedLines(old, next).map(change => {
    const [removed, put] = [
      linesAt(old, change.before).join(''),
      linesAt(next, change.after).join(''),
    ]
    const shorter = Math.min(removed.length, put.length)
    let head = 0
    while (head < shorter && removed[head] === put[head]) head += 1
    while (isWithin(removed, head) || isWithin(put, head)) head -= 1
    let tail = 0
    while (tail < shorter - head && removed.at(-1 - tail) === put.at(-1 - tail)) tail += 1
    while (isWithin(removed, removed.length - tail) || isWithin(put, put.length - tail)) tail -= 1
    const positionAt = (at: number): TextPosition => {
      const lines = linesOf(removed.slice(0, at))
      const last = lines.at(-1) ?? ''
      return last.endsWith('\n') || last === ''
        ? { line: change.before.start + lines.length, column: 0 }
        : { line: change.before.start + lines.length - 1, column: last.length }
    }
    return {
      from: positionAt(head),
      to: positionAt(removed.length - tail),
      insert: put.slice(head, put.length - tail),
    }
  })
}
