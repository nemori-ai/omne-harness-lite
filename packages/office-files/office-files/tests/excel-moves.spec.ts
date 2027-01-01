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
import { openPackage } from '../src/package.ts'
import { LIMITS } from './said.ts'

const open = (bytes: Uint8Array) => {
  const pack = openPackage(bytes, LIMITS)
  if (typeof pack === 'string') throw new Error(pack)
  return pack
}
type Rows = readonly (readonly MadeCell[])[]
type More = Readonly<{ after?: string; parts?: Parts; other?: string }>
const book = (rows: Rows, { after = '', parts = {}, other = 'SUM(账!B2:B5)' }: More = {}) =>
  workbook(
    [
      ['账', sheetXml(rows, after)],
      ['总', sheetXml([[{ f: other, v: 10 }]])],
    ],
    parts,
  )
const compared = (base: Uint8Array, now: Uint8Array, ...meant: string[]) => {
  const { changed, beyond, followed } = compareWorkbooks(open(base), open(now), meant)
  const said = (all: typeof changed) => all.map(({ at, how }) => `${at} ${how}`).sort()
  return { changed: said(changed), beyond: said(beyond), followed }
}

const BASE: Rows = [
  ['项', '钱'],
  ['甲', 1],
  ['乙', 2],
  ['丙', 3],
  ['丁', 4],
  ['合计', { f: 'SUM(B2:B5)', v: 10 }],
]
const INSERTED: Rows = [
  ...BASE.slice(0, 3),
  ['新', 5],
  ...BASE.slice(3, 5),
  ['合计', { f: 'SUM(B2:B6)', v: 15 }],
]

describe('a row put in', () => {
  it('moves what is below it and what points there, which is no change of its own', () => {
    expect(compared(book(BASE), book(INSERTED, { other: 'SUM(账!B2:B6)' }), '账!A4:B4')).toEqual({
      changed: ['账!4:4 new', '账!A4 new', '账!B4 new'],
      beyond: [],
      followed: ['账!B7'],
    })
  })

  it('is told of when nobody meant it, by the rows and the cells in them', () => {
    const now = book(INSERTED, { other: 'SUM(账!B2:B6)' })
    const { beyond } = compared(book(BASE), now)
    expect(beyond).toEqual(['账!4:4 new', '账!A4 new', '账!B4 new'])
    expect(compared(book(BASE), now, ...beyond.map(each => each.split(' ')[0]!)).beyond).toEqual([])
    expect(compared(book(BASE), now, '账!4:4').beyond).toEqual([])
  })

  it('leaves behind what still points where things were, and that cannot be meant', () => {
    const stale = [...INSERTED.slice(0, 6), ['合计', { f: 'SUM(B2:B5)', v: 11 }]] as Rows
    for (const meant of [['账!4:4'], ['账!4:4', '账!B7', '总!A1', '账', '总']])
      expect(compared(book(BASE), book(stale), ...meant).beyond).toEqual([
        '总!A1 left-behind',
        '账!B7 left-behind',
      ])
  })

  it('takes along merged cells, comments, tables, charts, names and where drawings stand', () => {
    const parts = (
      at: Readonly<{ note: string; table: string; row: number; chart: string; name: string }>,
    ): Parts => ({
      'xl/workbook.xml': `<workbook><sheets><sheet name="账" r:id="s0"/><sheet name="总" r:id="s1"/></sheets><definedNames><definedName name="钱">${at.name}</definedName></definedNames></workbook>`,
      'xl/worksheets/_rels/sheet1.xml.rels': relations(
        ['d', 'drawing', '../d.xml'],
        ['c', 'comments', '../c.xml'],
        ['t', 'table', '../t.xml'],
      ),
      'xl/c.xml': `<comments><comment ref="${at.note}"><text><t>注</t></text></comment></comments>`,
      'xl/t.xml': `<table name="单" displayName="单" ref="${at.table}"/>`,
      'xl/d.xml': `<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:row>${String(at.row)}</xdr:row></xdr:from><xdr:graphicFrame><c:chart r:id="k"/></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>`,
      'xl/_rels/d.xml.rels': relations(['k', 'chart', 'k.xml']),
      'xl/k.xml': `<c:chartSpace><c:val><c:f>${at.chart}</c:f></c:val></c:chartSpace>`,
    })
    const was = { note: 'B5', table: 'A1:B5', row: 4, chart: '账!$B$2:$B$5', name: '账!$B$2:$B$5' }
    const is = { note: 'B6', table: 'A1:B6', row: 5, chart: '账!$B$2:$B$6', name: '账!$B$2:$B$6' }
    const after = (row: number) =>
      `<mergeCells><mergeCell ref="A${String(row)}:C${String(row)}"/></mergeCells><conditionalFormatting sqref="B2:B${String(row - 2)}"><cfRule type="expression"><formula>B2&gt;$B$${String(row - 2)}</formula></cfRule></conditionalFormatting>`
    const base = book(BASE, { after: after(7), parts: parts(was) })
    const other = 'SUM(账!B2:B6)'
    const right = book(INSERTED, { after: after(8), parts: parts(is), other })
    expect(compared(base, right, '账!4:4').beyond).toEqual([])
    const wrong = book(INSERTED, { after: after(7), parts: parts(was), other })
    expect(compared(base, wrong, '账!4:4').beyond).toEqual(
      ['钱', '账 › 图表 1', '账 › 表格 单', '账!A7:C7', '账!B2:B5', '账!B5']
        .map(at => `${at} left-behind`)
        .sort(),
    )
  })
})

it('a row taken out is gone with its cells, and what took from it follows', () => {
  const now: Rows = [...BASE.slice(0, 2), ...BASE.slice(3, 5), ['合计', { f: 'SUM(B2:B4)', v: 8 }]]
  const removed = book(now, { other: 'SUM(账!B2:B4)' })
  expect(compared(book(BASE), removed, '账!A3:B3')).toEqual({
    changed: ['账!3:3 gone', '账!A3 gone', '账!B3 gone'],
    beyond: [],
    followed: ['账!B5'],
  })
  expect(compared(book(BASE), removed).beyond).toHaveLength(3)
})

it('rows in another order are changes where they stand, and nothing is left behind', () => {
  const before = [...BASE.slice(0, 5), ['戊', 6], ['己', 7], ['头', { f: 'B2', v: 1 }]] as Rows
  const now = [before[0]!, ...before.slice(2, 7), before[1]!, before[7]!]
  expect(compared(book(before), book(now), '账!A2:B7').beyond).toEqual([])
})

it('a column put in moves what is right of it', () => {
  const now = BASE.map(([name, money], at) => [name!, at === 0 ? '注' : `注${String(at)}`, money!])
  now[5]![2] = { f: 'SUM(C2:C5)', v: 10 }
  const after = book(now, { other: 'SUM(账!C2:C5)' })
  expect(compared(book(BASE), after, '账!B:B').beyond).toEqual([])
  expect(compared(book(BASE), after).beyond).toContain('账!B:B new')
  expect(compared(book(BASE), book(now), '账!B1:B9').beyond).toEqual(['总!A1 left-behind'])
})

it('a cell that changed besides is told of where it stands now, and may be written down where it stood', () => {
  const now = INSERTED.map(row => [...row])
  now[5]![1] = 40
  const after = book(now, { other: 'SUM(账!B2:B6)' })
  expect(compared(book(BASE), after, '账!4:4').beyond).toEqual(['账!B6 content'])
  for (const place of ['账!B6', '账!B5'])
    expect(compared(book(BASE), after, '账!4:4', place).beyond, place).toEqual([])
})

it('finds any rows put in and taken out of rows that differ, and nothing that moved is a change', () => {
  const names = Array.from({ length: 12 }, (_, at) => `行${String(at)}`)
  const some = fc.uniqueArray(fc.nat(11), { maxLength: 3 })
  fc.assert(
    fc.property(some, some, (out, put) => {
      const before = names.map((name, at): MadeCell[] => [
        name,
        at,
        { f: `B${String(at + 1)}*2`, v: at * 2 },
      ])
      const after: MadeCell[][] = []
      names.forEach((name, at) => {
        if (put.includes(at)) after.push([`新${String(at)}`, '加的'])
        if (!out.includes(at))
          after.push([name, at, { f: `B${String(after.length + 1)}*2`, v: at * 2 }])
      })
      const [one, other] = [
        workbook([['账', sheetXml(before)]]),
        workbook([['账', sheetXml(after)]]),
      ]
      const all = compareWorkbooks(open(one), open(other), [])
      const again = compareWorkbooks(
        open(one),
        open(other),
        all.beyond.map(({ at }) => at),
      )
      expect(again.beyond).toEqual([])
      expect(all.beyond.filter(({ how }) => how === 'left-behind')).toEqual([])
      if (out.length > 0 && put.length > 0) return
      expect(all.beyond.filter(({ how }) => how === 'content')).toEqual([])
    }),
  )
})

it('finds the rows put in and taken out where every row after them has another number', () => {
  const people = ['许青', '宋宁', '贺川', '陈默', '方圆', '江一', '陆平', '白露', '石磊', '叶舟']
  const some = fc.uniqueArray(fc.nat(9), { maxLength: 4 })
  const numberOf = fc.constantFrom(
    (at: number): MadeCell => at,
    (at: number): MadeCell => `HT-${String(at).padStart(3, '0')}`,
  )
  fc.assert(
    fc.property(some, some, numberOf, (out, put, numbered) => {
      const listedAs = (rows: readonly (readonly MadeCell[])[]) => [
        ['序号', '谁', '多少', '两倍'],
        ...rows.map((row, at) => [
          numbered(at + 1),
          ...row,
          { f: `C${String(at + 2)}*2`, v: Number(row[1]) * 2 },
        ]),
      ]
      const held = people.map((name, at) => [name, at * 7 + 3])
      const now = people.flatMap((name, at) => [
        ...(put.includes(at) ? [[`新来的${name}`, at * 11 + 200]] : []),
        ...(out.includes(at) ? [] : [[name, at * 7 + 3]]),
      ])
      const [one, other] = [held, now].map(rows => workbook([['账', sheetXml(listedAs(rows))]]))
      const { beyond } = compareWorkbooks(open(one!), open(other!), ['账!A:A'])
      expect(beyond.filter(({ how }) => how === 'left-behind')).toEqual([])
      // Some put in and some taken out may as well be rows between them that changed.
      if (out.length > 0 && put.length > 0) return
      const cells = beyond.filter(({ what, how }) => what === 'cell' && how === 'content')
      expect(cells).toEqual([])
    }),
    {
      examples: [
        [[], [3, 7], at => at],
        [[2], [5, 8], at => at],
      ],
    },
  )
})
