import { pageOf, readingText, written, type Section } from '@omne-harness/office-files'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { sheetXml, workbook } from '@omne-harness/office-files/testing'
import { read } from './said.ts'

const line = fc.record({ at: fc.string({ maxLength: 8 }), text: fc.string({ maxLength: 40 }) })
const sections: fc.Arbitrary<readonly Section[]> = fc.uniqueArray(
  fc.record({
    at: fc.string({ maxLength: 8 }),
    lines: fc.array(line, { minLength: 1, maxLength: 12 }),
  }),
  { maxLength: 6, selector: ({ at }) => at },
)

it('gives every line word for word or counts it among those left out, and tells the beginning of every section', () => {
  fc.assert(
    fc.property(sections, fc.nat(600), (all, room) => {
      const { lines, left } = pageOf({ sections: all }, room)
      const missing = [...left]
      const rest = [...lines]
      for (const section of all) {
        const gone =
          missing[0]?.at === section.at && missing[0].lines < section.lines.length
            ? missing.shift()!.lines
            : 0
        const shown = section.lines.slice(0, section.lines.length - gone)
        expect(shown.length).toBeGreaterThan(0)
        expect(rest.splice(0, shown.length)).toEqual(shown)
      }
      expect([rest, missing]).toEqual([[], []])
    }),
  )
})

it('uses the room it is given, and all of the lines when there is room for them', () => {
  fc.assert(
    fc.property(sections, all => {
      expect(pageOf({ sections: all })).toEqual({
        lines: all.flatMap(({ lines }) => lines),
        left: [],
      })
    }),
  )
})

it('says in the text how much of what is not shown', () => {
  const rows = Array.from({ length: 200 }, (_, row) => [`第${String(row)}行`, row])
  const reading = read(
    workbook([
      ['长', sheetXml(rows)],
      ['短', sheetXml([['只有一行']])],
    ]),
  )
  const text = readingText(reading, 400)
  expect(text).toContain('短!A1\t只有一行')
  expect(text).toMatch(/\[\d+ more lines in 长 are not shown\]\n\[to read them, .*\]$/u)
  const whole = readingText(reading)
  for (const each of pageOf(reading, 400).lines) expect(whole).toContain(written(each))
})

it('takes a sheet of more lines than a call takes arguments', () => {
  const lines = Array.from({ length: 400_000 }, (_, row) => ({ at: String(row), text: 'x' }))
  expect(pageOf({ sections: [{ at: '长', lines }] }).lines).toHaveLength(400_000)
})
