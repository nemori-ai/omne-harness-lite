import { pageOf, readingText, written, type Section } from '@omne-harness/office-files'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { document, paragraph, sheetXml, workbook } from '@omne-harness/office-files/testing'
import { read } from './said.ts'

const line = fc.record({ at: fc.string({ maxLength: 8 }), text: fc.string({ maxLength: 40 }) })
const sections: fc.Arbitrary<readonly Section[]> = fc.uniqueArray(
  fc.record({
    at: fc.string({ maxLength: 8 }),
    lines: fc.array(line, { minLength: 1, maxLength: 12 }),
  }),
  { maxLength: 6, selector: ({ at }) => at },
)

it('gives lines word for word, counts every other among those left out, and never gives more than there is room for', () => {
  fc.assert(
    fc.property(sections, fc.nat(900), (all, room) => {
      const { lines, left } = pageOf({ sections: all }, room)
      const gone = new Map(left.map(({ at, lines: count }) => [at, count]))
      const rest = [...lines]
      for (const section of all) {
        const shown = section.lines.slice(0, section.lines.length - (gone.get(section.at) ?? 0))
        expect(rest.splice(0, shown.length)).toEqual(shown)
        const [first] = section.lines
        const [cut] = rest
        if (shown.length > 0 || first === undefined || cut?.text.endsWith('…') !== true) continue
        if (cut.at === first.at && first.text.startsWith(cut.text.slice(0, -1))) rest.shift()
      }
      expect(rest).toEqual([])
      const size = lines.reduce((sum, line) => sum + written(line).length + 1, 0)
      expect(size).toBeLessThanOrEqual(room)
    }),
  )
})

it('tells the beginning of a line longer than all the room, and that it is not whole', () => {
  const reading = read(document(paragraph('字'.repeat(200_000))))
  const text = readingText(reading, 1_000)
  expect(text.length).toBeLessThan(1_300)
  expect(text).toMatch(/\n第 1 段\t字{900,}…\n\[1 more line in the file is not shown whole\]\n/u)
})

it('tells the beginning of as many parts as there is room for, and counts the others in a few words', () => {
  const body = Array.from(
    { length: 2_000 },
    (_, at) => paragraph(`第${String(at)}节`, 'H1') + paragraph('正文'.repeat(150)),
  )
  const text = readingText(read(document(body.join(''))), 10_000)
  expect(text.length).toBeLessThan(12_500)
  expect(text).toContain('\n第0节\theading: 第0节\n')
  expect(text).toMatch(/\[nor are \d+ more lines in \d+ parts after them\]/u)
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
  expect(text).toMatch(/\[\d+ more lines in 长 are not shown whole\]\n\[to read them, .*\]$/u)
  const whole = readingText(reading)
  for (const each of pageOf(reading, 400).lines) expect(whole).toContain(written(each))
})

it('takes a sheet of more lines than a call takes arguments', () => {
  const lines = Array.from({ length: 400_000 }, (_, row) => ({ at: String(row), text: 'x' }))
  expect(pageOf({ sections: [{ at: '长', lines }] }).lines).toHaveLength(400_000)
})
