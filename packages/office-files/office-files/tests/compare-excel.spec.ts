import {
  relations,
  sheetXml,
  workbook,
  type MadeCell,
  type Parts,
} from '@omne-harness/office-files/testing'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { compareWorkbooks } from '../src/compare-excel.ts'
import { EVERYTHING } from '../src/meant.ts'
import { flowFrom } from '../src/excel-flow.ts'
import { workbookFacts } from '../src/excel-facts.ts'
import { openPackage } from '../src/package.ts'
import { takenBy } from '../src/references.ts'
import { LIMITS } from './said.ts'

const open = (bytes: Uint8Array) => {
  const pack = openPackage(bytes, LIMITS)
  if (typeof pack === 'string') throw new Error(pack)
  return pack
}
type Rows = readonly (readonly MadeCell[])[]
const book = (rows: Rows, { after = '', parts = {} }: { after?: string; parts?: Parts } = {}) =>
  workbook(
    [
      ['预算', sheetXml(rows, after)],
      ['附', sheetXml([['不动']])],
    ],
    parts,
  )
const compared = (base: Uint8Array, now: Uint8Array, ...meant: string[]) =>
  compareWorkbooks(open(base), open(now), meant)
const said = (all: readonly Readonly<{ at: string; how: string }>[]) =>
  all.map(({ at, how }) => `${at} ${how}`)

const ROWS: Rows = [
  ['单价', 30],
  ['数量', 2],
  ['合计', { f: 'B1*B2', v: 60 }],
  ['旁的', { f: 'LEN(A1)', v: 2 }],
]
const withCell = (row: number, column: number, cell: MadeCell): Rows =>
  ROWS.map((cells, at) =>
    at === row ? cells.map((each, index) => (index === column ? cell : each)) : cells,
  )

describe('a cell', () => {
  it('that changed where it was meant to, and the values that follow from it', () => {
    const now = ROWS.map(row => [...row])
    now[0]![1] = 31
    now[2]![1] = { f: 'B1*B2', v: 62 }
    expect(compared(book(ROWS), book(now), '预算!B1')).toEqual({
      changed: [{ at: '预算!B1', what: 'cell', how: 'content' }],
      followed: ['预算!B3'],
      notices: [],
      beyond: [],
      unknown: [],
    })
  })

  it.each<[string, MadeCell, string]>([
    ['another value', 9, 'content'],
    ['the value instead of the formula', 60, 'content'],
    ['another formula', { f: 'B1+B2', v: 32 }, 'content'],
    ['nothing', '', 'gone'],
  ])('that holds %s and was not named is beyond what was meant', (_, cell, how) => {
    const now = book(withCell(2, 1, cell))
    expect(said(compared(book(ROWS), now, '预算!B1').beyond)).toEqual([`预算!B3 ${how}`])
    for (const meant of ['预算!B3', '预算!A2:C9', '预算', EVERYTHING])
      expect(compared(book(ROWS), now, meant).beyond, meant).toEqual([])
    for (const meant of ['预算!B4', '预算!A1:B2', '附'])
      expect(said(compared(book(ROWS), now, meant).beyond), meant).toEqual([`预算!B3 ${how}`])
  })

  it('whose value is old, lost, or another by itself is told of and stops nothing', () => {
    const notices = (rows: Rows, ...meant: string[]) => compared(book(ROWS), book(rows), ...meant)
    expect(notices(withCell(0, 1, 31), '预算!B1')).toMatchObject({
      beyond: [],
      notices: [{ what: 'maybe-old', at: ['预算!B3'] }],
    })
    expect(notices(withCell(2, 1, { f: 'B1*B2' }))).toMatchObject({
      beyond: [],
      notices: [{ what: 'not-calculated', at: ['预算!B3'] }],
    })
    expect(notices(withCell(3, 1, { f: 'LEN(A1)', v: 5 }))).toMatchObject({
      beyond: [],
      followed: [],
      notices: [{ what: 'by-itself', at: ['预算!B4'] }],
    })
  })

  it('is the same however a program writes it', () => {
    const one =
      '<worksheet><sheetData><row r="1"><c r="A1"><v>2.2999999999999998</v></c><c r="B1" t="s"><v>0</v></c><c r="C1"><f t="shared" ref="C1:C2" si="0">A1 * $A$1</f><v>1</v></c></row><row r="2"><c r="C2"><f t="shared" si="0"/><v>1</v></c><c r="D2"/></row></sheetData></worksheet>'
    const other =
      '<x:worksheet><x:sheetData><x:row><x:c><x:v>2.3</x:v></x:c><x:c t="inlineStr"><x:is><x:t>字</x:t></x:is></x:c><x:c><x:f>A1*$A$1</x:f><x:v>1.0</x:v></x:c></x:row><x:row r="2"><x:c r="C2"><x:f>A2*$A$1</x:f><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>'
    const texts = {
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['t', 'sharedStrings', 'sharedStrings.xml'],
      ),
      'xl/sharedStrings.xml': '<sst><si><t>字</t></si></sst>',
    }
    expect(compared(workbook([['表', one]], texts), workbook([['表', other]]))).toMatchObject({
      changed: [],
      beyond: [],
      notices: [],
    })
  })
})

describe('what is not a cell', () => {
  const rels = relations(
    ['d', 'drawing', '../drawings/drawing1.xml'],
    ['c', 'comments', '../comments1.xml'],
  )
  const chart = (title: string) =>
    `<c:chartSpace><c:title><a:t>${title}</a:t></c:title><c:barChart><c:val><c:f>预算!B1:B2</c:f><c:numCache><c:v>${String(title.length)}</c:v></c:numCache></c:val></c:barChart></c:chartSpace>`
  const anchor =
    '<xdr:twoCellAnchor><xdr:graphicFrame><c:chart r:id="a"/></xdr:graphicFrame></xdr:twoCellAnchor>'
  const full: Parts = {
    'xl/worksheets/_rels/sheet1.xml.rels': rels,
    'xl/drawings/drawing1.xml': `<xdr:wsDr>${anchor}</xdr:wsDr>`,
    'xl/drawings/_rels/drawing1.xml.rels': relations(['a', 'chart', '../charts/chart1.xml']),
    'xl/charts/chart1.xml': chart('花费'),
    'xl/comments1.xml': '<comments><comment ref="B1"><text><t>含税</t></text></comment></comments>',
  }
  const after =
    '<mergeCells><mergeCell ref="A6:B6"/></mergeCells><dataValidations><dataValidation type="list" sqref="C1"><formula1>"是,否"</formula1></dataValidation></dataValidations><headerFooter><oddHeader>内部</oddHeader></headerFooter>'
  const base = book(ROWS, { after, parts: full })

  it('is lost without a word, and is found', () => {
    const lost = ['预算 › 图表 1 gone', '预算 › 页眉 gone', '预算!B1 gone']
    for (const meant of ['预算!A1:Z99', '预算', EVERYTHING])
      expect(said(compared(base, book(ROWS), meant).beyond).sort(), meant).toEqual(lost)
    expect(said(compared(base, book(ROWS), '附').beyond).sort()).toEqual(
      [...lost, '预算!A6:B6 gone', '预算!C1 gone'].sort(),
    )
    const named = compared(base, book(ROWS), '预算', '预算 › 图表 1', '预算!B1', '预算 › 页眉')
    expect(named.beyond).toEqual([])
    expect(named.changed).toHaveLength(5)
  })

  it('is new only where something was meant', () => {
    expect(said(compared(book(ROWS), base, '预算!A1').beyond)).toContain('预算 › 图表 1 new')
    expect(compared(book(ROWS), base, '预算').beyond).toEqual([])
  })

  it('has changed when it says something else, and not when only its stored numbers did', () => {
    const now = (xml: string) =>
      book(ROWS, { after, parts: { ...full, 'xl/charts/chart1.xml': xml } })
    expect(said(compared(base, now(chart('费用')), '预算').beyond)).toEqual([
      '预算 › 图表 1 content',
    ])
    expect(compared(base, now(chart('花费').replace('<c:v>2<', '<c:v>7<'))).beyond).toEqual([])
  })

  it('is a macro: changed or new it is beyond, whatever was written down', () => {
    const macros = (bytes: string): Parts => ({
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['s1', 'worksheet', 'worksheets/sheet2.xml'],
        ['m', 'vbaProject', 'vbaProject.bin'],
      ),
      'xl/vbaProject.bin': bytes,
    })
    const one = book(ROWS, { parts: macros('一') })
    for (const [before, now] of [
      [one, book(ROWS, { parts: macros('二') })],
      [book(ROWS), one],
    ] as const)
      expect(compared(before, now, '宏', EVERYTHING).beyond).toMatchObject([{ what: 'macros' }])
  })
})

it('tells of a sheet once when it is gone, new or stands elsewhere', () => {
  const sheets = (...names: string[]) => workbook(names.map(name => [name, sheetXml([[name]])]))
  const base = sheets('甲', '乙', '丙')
  expect(said(compared(base, sheets('甲', '丙')).beyond)).toEqual(['乙 gone'])
  expect(compared(base, sheets('甲', '丙'), '乙')).toMatchObject({ beyond: [], unknown: [] })
  expect(said(compared(base, sheets('甲', '乙', '新', '丙')).beyond)).toEqual(['新 new'])
  expect(compared(base, sheets('乙', '甲', '丙'), '乙').beyond).toMatchObject([
    { at: '全部内容', what: 'order of the sheets' },
  ])
})

it('says which of the places written down are in neither file', () => {
  const places = ['预算!B1', '预算!ZZ9', '没有!A1', '预算 › 图表 9', '附', EVERYTHING]
  expect(compared(book(ROWS), book(ROWS), ...places).unknown).toEqual(['没有!A1', '预算 › 图表 9'])
})

it('puts every difference in one class, and writing down all that was beyond leaves nothing beyond', () => {
  const change = fc.record({
    row: fc.nat(3),
    column: fc.nat(1),
    cell: fc.constantFrom<MadeCell[]>(7, '改', '', { f: 'B1+9', v: 1 }),
  })
  fc.assert(
    fc.property(fc.array(change, { maxLength: 4 }), fc.nat(3), (changes, named) => {
      const now = ROWS.map(row => [...row])
      for (const { row, column, cell } of changes) now[row]![column] = cell
      const places = changes
        .slice(0, named)
        .map(({ row, column }) => `预算!${'AB'[column]!}${String(row + 1)}`)
      const first = compared(book(ROWS), book(now), ...places)
      const all = [...first.changed, ...first.beyond].map(({ at }) => at)
      expect(new Set(all).size).toBe(all.length)
      const again = compared(book(ROWS), book(now), ...places, ...first.beyond.map(({ at }) => at))
      expect(again.beyond).toEqual([])
      expect(again.changed.map(({ at }) => at).sort()).toEqual(all.sort())
    }),
  )
})

it.each([
  [
    "SUM(A1:$B$2)+'它''s 表'!C3",
    [
      [undefined, [1, 1, 2, 2]],
      ["它's 表", [3, 3, 3, 3]],
    ],
    [],
  ],
  ['附!A:B&"A9"&LOG10(税率)', [['附', [1, 1, 2, 1_048_576]]], ['税率']],
  ['SUM(2:3)*Table1', [[undefined, [1, 2, 16_384, 3]]], ['Table1']],
])('takes from %s what it names', (formula, cells, names) => {
  const taken = takenBy(formula)
  expect(taken.cells.map(({ sheet, range }) => [sheet, range])).toEqual(cells)
  expect(taken).toMatchObject({ names, isOpen: false })
})

it('follows a change through chains, names, tables, whole columns and what cannot be told', () => {
  const rows: Rows = [
    [1, { f: 'A1+1', v: 2 }, { f: 'B1+1', v: 3 }, { f: 'SUM(C:C)', v: 3 }, { f: '税率*2', v: 2 }],
    [5, { f: 'A2', v: 5 }, '', { f: 'INDIRECT("A"&1)', v: 1 }, { f: 'SUM(单子)', v: 1 }],
  ]
  const bytes = workbook(
    [
      ['预算', sheetXml(rows)],
      ['附', sheetXml([[{ f: '预算!D1', v: 3 }]])],
    ],
    {
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="预算" r:id="s0"/><sheet name="附" r:id="s1"/></sheets><definedNames><definedName name="税率">预算!$A$1</definedName></definedNames></workbook>',
      'xl/worksheets/_rels/sheet1.xml.rels': relations(['t', 'table', '../tables/table1.xml']),
      'xl/tables/table1.xml': '<table name="单子" displayName="单子" ref="A1:A2"/>',
    },
  )
  const isReached = flowFrom(workbookFacts(open(bytes)), ['预算!A1'])
  const reached = ['B1', 'C1', 'D1', 'E1', 'B2', 'D2', 'E2'].filter(place =>
    isReached('预算', place),
  )
  expect(reached).toEqual(['B1', 'C1', 'D1', 'E1', 'D2', 'E2'])
  expect(isReached('附', 'A1')).toBe(true)
})
