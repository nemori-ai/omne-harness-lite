import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { carried, changedLines, endOf, linesAt, linesOf, spliced, untouched } from '../src/lines.ts'
import { textEdits } from '../src/text-edits.ts'
import { applied } from '../src/testing/index.ts'

const text = fc
  .tuple(
    fc.array(fc.constantFrom('}', '', 'a', 'b', 'let x = 1', 'let y = 1', 'c\r', '😀', '😃'), {
      maxLength: 12,
    }),
    fc.boolean(),
  )
  .map(([lines, isEnded]) => lines.join('\n') + (isEnded && lines.length > 0 ? '\n' : ''))

describe('the lines that differ between two texts', () => {
  it('lead from the one to the other, with an equal line between any two', () => {
    fc.assert(
      fc.property(text, text, (before, after) => {
        const [old, next] = [linesOf(before), linesOf(after)]
        const changes = changedLines(old, next)
        expect(
          spliced(
            old,
            changes.map(({ from, to }) => ({ at: from, put: linesAt(next, to) })),
          ),
        ).toBe(after)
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

describe('a span of lines when the text around it changes', () => {
  const change = (start: number, removes: number, adds: number) => [
    { from: { start, count: removes }, to: { start, count: adds } },
  ]
  const span = { start: 2, count: 3 }
  it.each([
    ['above it', change(0, 1, 3), { start: 4, count: 3 }, [{ start: 4, count: 3 }]],
    ['below it', change(6, 1, 3), span, [span]],
    [
      'within it',
      change(3, 1, 2),
      { start: 2, count: 4 },
      [
        { start: 2, count: 1 },
        { start: 5, count: 1 },
      ],
    ],
    ['put in right before it', change(2, 0, 1), { start: 2, count: 4 }, [{ start: 3, count: 3 }]],
    ['put in right after it', change(5, 0, 1), { start: 2, count: 4 }, [span]],
    [
      'reaching into it from above',
      change(1, 2, 1),
      { start: 2, count: 2 },
      [{ start: 2, count: 2 }],
    ],
    ['reaching out of it below', change(4, 3, 1), { start: 2, count: 2 }, [{ start: 2, count: 2 }]],
    ['over all of it and more', change(1, 5, 1), { start: 2, count: 0 }, []],
  ])('%s', (_where, changes, held, left) => {
    expect(carried([span], changes)).toEqual([held])
    expect(untouched([span], changes)).toEqual(left)
  })

  it('gives lines put in between two spans that meet to the first of them alone', () => {
    const spans = [
      { start: 0, count: 2 },
      { start: 2, count: 1 },
    ]
    expect(carried(spans, change(2, 0, 1))).toEqual([
      { start: 0, count: 3 },
      { start: 3, count: 1 },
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
