import { changedLines, linesOf } from '@omne-harness/line-changes'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { carried, endOf, linesAt, spliced, untouched } from '../src/lines.ts'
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

describe('a span of lines when the text around it changes', () => {
  const change = (start: number, removes: number, adds: number) => [
    { before: { start, count: removes }, after: { start, count: adds } },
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
