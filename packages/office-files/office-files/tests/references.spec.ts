import fc from 'fast-check'
import { expect, it } from 'vitest'
import { shifted } from '../src/references.ts'
import { columnLetters } from '../src/table-rows.ts'

it.each([
  ['A1+$A1+A$1+$A$1', 1, 2, 'C2+$A2+C$1+$A$1'],
  ['SUM(AA10:XFC11)', 1, 1, 'SUM(AB11:XFD12)'],
  ['B2', -1, -1, 'A1'],
  ['A1', -1, 0, '#REF!'],
  ['A1', 0, -1, '#REF!'],
  ['XFD1+A1048576', 0, 1, '#REF!+B1048576'],
  ['XFD1+A1048576', 1, 0, 'XFD2+#REF!'],
  ['SUM(A:$B)+SUM(3:$4)', 2, 1, 'SUM(B:$B)+SUM(5:$4)'],
  ['SUM(A:B)', 5, -1, 'SUM(#REF!)'],
  ['SUM(1:2)', -1, 5, 'SUM(#REF!)'],
  ['"A1"&A1&"说""B2"""', 1, 0, '"A1"&A2&"说""B2"""'],
  ["'A1 表'!B2+甲1!C3+Sheet1!D4", 1, 1, "'A1 表'!C3+甲1!D4+Sheet1!E5"],
  ["'它''s A1'!B2", 1, 0, "'它''s A1'!B3"],
  ['[1]表!A1+Table1[Q1]', 1, 0, '[1]表!A2+Table1[Q1]'],
  ['LOG10(A1)+ATAN2(B1,C1)', 1, 0, 'LOG10(A2)+ATAN2(B2,C2)'],
  ['tax_2020+rate.A1+XFE1+价A1', 1, 1, 'tax_2020+rate.A1+XFE1+价A1'],
  ['A1048576', 0, 0, 'A1048576'],
])(
  'reads %s, %i rows down and %i columns on, as what it means there',
  (from, rows, columns, to) => {
    expect(shifted(from, rows, columns)).toBe(to)
  },
)

it('comes back to what it was', () => {
  const reference = fc
    .record({
      c: fc.integer({ min: 20, max: 700 }),
      r: fc.integer({ min: 20, max: 9_000 }),
      holds: fc.nat(3),
    })
    .map(
      ({ c, r, holds }) =>
        `${holds & 1 ? '$' : ''}${columnLetters(c)}${holds & 2 ? '$' : ''}${String(r)}`,
    )
  const step = fc.integer({ min: -19, max: 19 })
  fc.assert(
    fc.property(fc.array(reference, { minLength: 1 }), step, step, (cells, rows, columns) => {
      const formula = `SUM(${cells.join(',')})&"A1"`
      expect(shifted(shifted(formula, rows, columns), -rows, -columns)).toBe(formula)
    }),
  )
})
