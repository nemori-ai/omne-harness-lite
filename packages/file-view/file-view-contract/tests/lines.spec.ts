import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { changedLines, endOf, linesAt, linesOf } from '../src/lines.ts'
import { textEdits, type TextEdit, type TextPosition } from '../src/text-edits.ts'

const text = fc
  .tuple(
    fc.array(fc.constantFrom('}', '', 'a', 'b', 'let x = 1', 'let y = 1', 'c\r', '😀', '😃'), {
      maxLength: 12,
    }),
    fc.boolean(),
  )
  .map(([lines, isEnded]) => lines.join('\n') + (isEnded && lines.length > 0 ? '\n' : ''))

function applied(before: string, edits: readonly TextEdit[]): string {
  const lines = linesOf(before)
  const at = ({ line, column }: TextPosition) => lines.slice(0, line).join('').length + column
  return edits
    .toReversed()
    .reduce(
      (text, { from, to, insert }) => text.slice(0, at(from)) + insert + text.slice(at(to)),
      before,
    )
}

describe('the lines that differ between two texts', () => {
  it('lead from the one to the other, with an equal line between any two', () => {
    fc.assert(
      fc.property(text, text, (before, after) => {
        const [old, next] = [linesOf(before), linesOf(after)]
        const changes = changedLines(old, next)
        const led = changes
          .toReversed()
          .reduce<readonly string[]>(
            (lines, { from, to }) => lines.toSpliced(from.start, from.count, ...linesAt(next, to)),
            old,
          )
        expect(led.join('')).toBe(after)
        for (const [at, { from, to }] of changes.entries()) {
          const earlier = changes[at - 1]
          if (earlier === undefined) continue
          expect(from.start).toBeGreaterThan(endOf(earlier.from))
          expect(from.start - endOf(earlier.from)).toBe(to.start - endOf(earlier.to))
        }
      }),
      { numRuns: 2000 },
    )
  })

  it('are as few as they can be', () => {
    const longestCommon = (a: readonly string[], b: readonly string[]): number => {
      const rows = a.reduce<number[]>(
        (row, one) =>
          b.reduce<number[]>(
            (next, other, at) => [
              ...next,
              one === other ? (row[at] ?? 0) + 1 : Math.max(row[at + 1] ?? 0, next[at] ?? 0),
            ],
            [0],
          ),
        Array.from({ length: b.length + 1 }, () => 0),
      )
      return rows.at(-1) ?? 0
    }
    fc.assert(
      fc.property(text, text, (before, after) => {
        const [old, next] = [linesOf(before), linesOf(after)]
        const removed = changedLines(old, next).reduce((sum, { from }) => sum + from.count, 0)
        expect(old.length - removed).toBe(longestCommon(old, next))
      }),
      { numRuns: 2000 },
    )
  })

  it('are one change of everything between the ends when the texts are too far apart to tell', () => {
    const lines = (word: string) => Array.from({ length: 3000 }, (_, at) => `${word}${at}\n`)
    expect(changedLines(['a\n', ...lines('x'), 'z\n'], ['a\n', ...lines('y'), 'z\n'])).toEqual([
      { from: { start: 1, count: 3000 }, to: { start: 1, count: 3000 } },
    ])
  })
})

describe('the edits a view is given', () => {
  it('lead from the one text to the other', () => {
    fc.assert(
      fc.property(text, text, (before, after) => {
        expect(applied(before, textEdits(before, after))).toBe(after)
      }),
      { numRuns: 2000 },
    )
  })

  it('leave alone every character that stays, so a caret beside one keeps its place', () => {
    expect(textEdits('a\nlet x = 1\nb\n', 'a\nlet total = 1\nb\n')).toEqual([
      { from: { line: 1, column: 4 }, to: { line: 1, column: 5 }, insert: 'total' },
    ])
  })

  it('cut neither a character nor the end of a line in two', () => {
    expect(textEdits('😀\n', '😃\n')).toEqual([
      { from: { line: 0, column: 0 }, to: { line: 0, column: 2 }, insert: '😃' },
    ])
    expect(textEdits('a\r\n', 'a\n')).toEqual([
      { from: { line: 0, column: 1 }, to: { line: 1, column: 0 }, insert: '\n' },
    ])
  })
})
