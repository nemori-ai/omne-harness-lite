import { editOffice, type Edit } from '@omne-harness/office-files'
import {
  document,
  paragraph,
  relations,
  shape,
  sheetXml,
  slides,
  workbook,
  type MadeCell,
} from '@omne-harness/office-files/testing'
import fc from 'fast-check'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { LIMITS, said } from './said.ts'

const edited = (bytes: Uint8Array, ...edits: Edit[]): Uint8Array => {
  const answer = editOffice(bytes, edits, LIMITS)
  if (typeof answer === 'string' || 'refused' in answer) throw new Error(JSON.stringify(answer))
  return answer.bytes
}
const refusal = (bytes: Uint8Array, ...edits: Edit[]) => {
  const answer = editOffice(bytes, edits, LIMITS)
  return typeof answer === 'object' && 'refused' in answer ? answer.refused : answer
}
const partsOf = (bytes: Uint8Array) =>
  Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, part]) => [name, strFromU8(part)]),
  )
const otherParts = (before: Uint8Array, after: Uint8Array) => {
  const [one, other] = [partsOf(before), partsOf(after)]
  expect(Object.keys(other)).toEqual(Object.keys(one))
  return Object.keys(one).filter(name => one[name] !== other[name])
}
const KEPT = { 'xl/charts/chart1.xml': '<c:chartSpace/>', 'xl/vbaProject.bin': '宏的字节' }

/** Cells stand in rows, rows in the one place for them, and nothing stands beside. */
const WHOLE =
  /^<worksheet><sheetData>(?:<row [^>]*>(?:<c [^>]*(?:\/>|>(?:(?!<\/?c[ >]|<\/?row).)*<\/c>))*<\/row>)*<\/sheetData><\/worksheet>$/su

describe('a cell', () => {
  const cell: fc.Arbitrary<MadeCell> = fc.oneof(
    fc.integer({ min: -999, max: 999 }),
    fc.constantFrom('', '甲', '乙 & <丙>'),
    fc.record({ f: fc.constantFrom('A1+1', 'SUM(A1:B2)'), v: fc.integer({ min: 0, max: 9 }) }),
  )
  const grid = fc.array(fc.array(cell, { minLength: 1, maxLength: 4 }), { maxLength: 4 })
  const content = fc.oneof(
    fc.record({ value: fc.oneof(fc.integer(), fc.boolean(), fc.constant(null)) }),
    fc.record({ value: fc.constantFrom('新', ' 两头空 ', '<b>&"', '一\n二') }),
    fc.record({ formula: fc.constantFrom('A1&"<"', '1+2') }),
  )
  const cellsOf = (bytes: Uint8Array) =>
    new Map(
      [
        ...partsOf(bytes)['xl/worksheets/sheet1.xml']!.matchAll(
          /<c r="([A-Z]+\d+)".*?(?:\/>|<\/c>)/gsu,
        ),
      ].map(([whole, place]) => [place!, whole]),
    )

  it('changes alone: every other cell is written as it was, and so is every other part', () => {
    fc.assert(
      fc.property(grid, fc.nat(6), fc.nat(5), content, (rows, row, column, given) => {
        const place = `${String.fromCharCode(65 + column)}${String(row + 1)}`
        const before = workbook([['表', sheetXml(rows)]], KEPT)
        const after = edited(before, { at: `表!${place}`, ...given })
        expect(otherParts(before, after)).toEqual(
          otherParts(before, after).filter(name => name === 'xl/worksheets/sheet1.xml'),
        )
        const [was, is] = [cellsOf(before), cellsOf(after)]
        was.delete(place)
        expect(is.delete(place)).toBe(true)
        expect(is).toEqual(was)
        expect(partsOf(after)['xl/worksheets/sheet1.xml']).toMatch(WHOLE)
        const order = [...cellsOf(after).keys()].map(at => [
          Number(at.replace(/\D/gu, '')),
          at.charCodeAt(0),
        ])
        expect(order).toEqual(order.toSorted((a, b) => a[0]! - b[0]! || a[1]! - b[1]!))
      }),
    )
  })

  it('reads as what it was given, and keeps its looks', () => {
    const sheet =
      '<worksheet><sheetData><row r="2"><c r="B2" s="3" t="s"><v>0</v></c></row></sheetData></worksheet>'
    const file = workbook([['价', sheet]])
    const after = edited(file, { at: '价!B2', value: 310_000 }, { at: '价!A1', formula: 'B2*2' })
    expect(said(after)).toContain('价!B2 | 310000')
    expect(said(after)).toContain('价!A1 | =B2*2 → no value is stored')
    expect(partsOf(after)['xl/worksheets/sheet1.xml']).toContain(
      '<c r="B2" s="3"><v>310000</v></c>',
    )
  })

  it('is written with the prefix its sheet has, into rows and sheets that hold nothing', () => {
    const made = (data: string) => workbook([['表', `<x:worksheet>${data}</x:worksheet>`]])
    for (const data of ['<x:sheetData/>', '<x:sheetData><x:row r="2" ht="9"/></x:sheetData>']) {
      const after = edited(made(data), { at: '表!C2', value: '字' }, { at: '表!B1', value: 1 })
      expect(said(after).slice(1)).toEqual(['表!B1 | 1', '表!C2 | 字'])
    }
  })

  it('gives its formula to those that took it from there before it is gone', () => {
    const sheet =
      '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*$A$1&amp;"A1"</f><v>1</v></c></row><row r="2"><c r="B2"><f t="shared" si="0"/><v>2</v></c></row><row r="3"><c r="B3"><f t="shared" si="0"></f><v>3</v></c></row></sheetData></worksheet>'
    const file = workbook([['表', sheet]])
    expect(
      said(edited(file, { at: '表!B1', value: 7 })).filter(line => line.includes('=')),
    ).toEqual(['表!B2 | =A2*$A$1&"A1" → 2', '表!B3 | =A3*$A$1&"A1" → 3'])
    expect(
      said(edited(file, { at: '表!B2', value: 7 })).filter(line => line.includes('=')),
    ).toEqual(['表!B1 | =A1*$A$1&"A1" filled over B1:B3 → 1'])
  })

  it('leaves the order of calculation when it holds no formula any more, and the order goes with its last', () => {
    const rows = [
      [
        { f: '1+1', v: 2 },
        { f: '2+2', v: 4 },
      ],
    ]
    const chain = (cells: string) => `<calcChain>${cells}</calcChain>`
    const file = workbook([['表', sheetXml(rows)]], {
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="表" sheetId="5" r:id="s0"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['c', 'calcChain', 'calcChain.xml'],
      ),
      'xl/calcChain.xml': chain('<c r="A1" i="5"/><c r="B1"/>'),
    })
    const one = partsOf(edited(file, { at: '表!A1', value: 2 }))
    expect(one['xl/calcChain.xml']).toBe(chain('<c r="B1" i="5"/>'))
    const none = partsOf(edited(file, { at: '表!A1', value: 2 }, { at: '表!B1', value: 4 }))
    expect(none['xl/calcChain.xml']).toBeUndefined()
    expect(none['xl/_rels/workbook.xml.rels']).not.toContain('calcChain')
  })

  it('is not changed where the change would break more than it, and then nothing is', () => {
    const sheet = sheetXml(
      [
        ['名', '价'],
        [1, 2],
      ],
      '<mergeCells><mergeCell ref="A2:B3"/></mergeCells>',
    ).replace(
      '</sheetData>',
      '<row r="5"><c r="A5"><f t="array" ref="A5:A6">B1:B2</f><v>1</v></c></row></sheetData>',
    )
    const file = workbook([['表', sheet]], {
      'xl/worksheets/_rels/sheet1.xml.rels': relations(['t', 'table', '../tables/table1.xml']),
      'xl/tables/table1.xml': '<table ref="A1:B2"/>',
    })
    const value = 9
    expect(
      refusal(
        file,
        { at: '表!A1', value },
        { at: '表!B3', value },
        { at: '表!A6', value },
        { at: '表!C1', value },
      ),
    ).toEqual([
      { at: '表!A1', why: 'table-header' },
      { at: '表!B3', why: 'inside-merged' },
      { at: '表!A6', why: 'part-of-more' },
    ])
    expect(said(edited(file, { at: '表!A2', value }))).toContain('表!A2:B2 | 9 | 2')
  })

  it.each<[string, Edit, string]>([
    ['no such sheet', { at: '别的!A1', value: 1 }, 'not-found'],
    ['no cell', { at: '表!A0', value: 1 }, 'not-found'],
    ['a cell past the last column', { at: '表!XFE1', value: 1 }, 'not-found'],
    ['a range', { at: '表!A1:B2', value: 1 }, 'not-found'],
    ['a number that is none', { at: '表!A1', value: NaN }, 'not-writable'],
    ['a text longer than a cell', { at: '表!A1', value: '长'.repeat(32_768) }, 'not-writable'],
    ['a sign no file can hold', { at: '表!A1', value: '\u0001' }, 'not-writable'],
    ['a formula of nothing', { at: '表!A1', formula: ' ' }, 'not-writable'],
    ['a wording', { at: '表!A1', from: '甲', to: '乙' }, 'other-kind'],
  ])('is not changed for %s', (_, edit, why) => {
    expect(refusal(workbook([['表', sheetXml([['甲']])]]), edit)).toEqual([{ at: edit.at, why }])
  })

  it('is written as the kind it is given: a text, a truth, a number, nothing', () => {
    const file = workbook([['表', sheetXml([['一', 2, 3, 4, 5]])]])
    const sheet = partsOf(
      edited(
        file,
        { at: '表!A1', value: 'A&\r' },
        { at: '表!B1', value: true },
        { at: '表!C1', value: false },
        { at: '表!D1', value: null },
        { at: '表!AA1', value: -0.5 },
      ),
    )['xl/worksheets/sheet1.xml']
    expect(sheet).toBe(
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t xml:space="preserve">A&amp;&#13;</t></is></c><c r="B1" t="b"><v>1</v></c><c r="C1" t="b"><v>0</v></c><c r="D1"/><c r="E1"><v>5</v></c><c r="AA1"><v>-0.5</v></c></row></sheetData></worksheet>',
    )
  })

  it('is found in a sheet that does not say where its rows and cells are', () => {
    const sheet =
      '<worksheet><sheetData><row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row></sheetData></worksheet>'
    const after = edited(
      workbook([['表', sheet]]),
      { at: '表!B1', value: 8 },
      { at: '表!A2', value: 9 },
    )
    expect(said(after).slice(1)).toEqual(['表!A1:B1 | 1 | 8', '表!A2 | 9'])
  })

  it('is no header where a table has none, and below the header of one that has', () => {
    const withTable = (table: string) =>
      workbook(
        [
          [
            '表',
            sheetXml([
              ['名', '价'],
              ['甲', 2],
            ]),
          ],
        ],
        {
          'xl/worksheets/_rels/sheet1.xml.rels': relations(
            ['t', 'table', '../tables/table1.xml'],
            ['o', 'comments', '../c.xml'],
          ),
          'xl/tables/table1.xml': table,
          'xl/c.xml': '<comments/>',
        },
      )
    const [header, row] = [
      { at: '表!B1', value: 1 },
      { at: '表!B2', value: 1 },
    ]
    const has = withTable('<table ref="A1:B2"><autoFilter ref="A2:B2"/></table>')
    expect(refusal(has, header)).toEqual([{ at: '表!B1', why: 'table-header' }])
    expect(said(edited(has, row))).toContain('表!A2:B2 | 甲 | 1')
    const none = withTable('<table ref="A1:B2" headerRowCount="0"/>')
    expect(said(edited(none, header))).toContain('表!A1:B1 | 名 | 1')
  })

  it('is not changed twice at once', () => {
    const twice = { at: '表!A1', value: 1 }
    expect(refusal(workbook([['表', sheetXml([['甲']])]]), twice, twice)).toEqual([
      { at: '表!A1', why: 'twice' },
    ])
  })
})

describe('a wording', () => {
  const run = (text: string, looks = '') => `<w:r>${looks}<w:t>${text}</w:t></w:r>`
  const split = `<w:p>${run('违约')}${run('金为', '<w:rPr><w:b/></w:rPr>')}${run(' 5%。')}</w:p>`

  it('changes across the pieces it is written in, looks as it began, and nothing else does', () => {
    const before = document(paragraph('付款', 'H1') + split + paragraph('违约金为 5%'), KEPT)
    const after = edited(before, {
      at: '付款 › 第 1 段',
      from: '违约金为 5%',
      to: '违约金是 <8%> ',
    })
    expect(said(after)).toEqual([
      '付款 | heading: 付款',
      '付款 › 第 1 段 | 违约金是 <8%> 。',
      '付款 › 第 2 段 | 违约金为 5%',
    ])
    expect(otherParts(before, after)).toEqual(['word/document.xml'])
    expect(partsOf(after)['word/document.xml']).toContain(
      '<w:t xml:space="preserve">违约金是 &lt;8%&gt; </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t></w:t>',
    )
  })

  it('changes in a cell of a table, in a header, and twice in one paragraph', () => {
    const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`
    const body = `<w:tbl><w:tr>${cell('期')}${cell('比例')}</w:tr></w:tbl>${paragraph('甲乙丙')}`
    const file = document(body, { 'word/header1.xml': `<w:hdr>${paragraph('内部')}</w:hdr>` }, [
      ['h', 'header', 'header1.xml'],
    ])
    const after = edited(
      file,
      { at: '表 1!B1', from: '比例', to: '成数' },
      { at: '页眉 › 第 1 段', from: '内部', to: '公开' },
      { at: '第 1 段', from: '甲', to: '子' },
      { at: '第 1 段', from: '丙', to: '寅' },
    )
    expect(said(after)).toEqual([
      '表 1!A1:B1 | 期 | 成数',
      '第 1 段 | 子乙寅',
      '页眉 › 第 1 段 | 公开',
    ])
  })

  it('changes on a slide, in its tables and in its notes', () => {
    const cell = `<a:tc><a:txBody><a:p><a:r><a:t>450万</a:t></a:r></a:p></a:txBody></a:tc>`
    const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="表格 1"/></p:nvGraphicFramePr><a:tbl><a:tr>${cell}</a:tr></a:tbl></p:graphicFrame>`
    const file = slides([shape('标题 1', '少等 5 分钟', '第二行') + table], {
      'ppt/slides/_rels/slide1.xml.rels': relations(['n', 'notesSlide', '../notes1.xml']),
      'ppt/notes1.xml': `<p:notes>${shape('备注占位符', '先讲照片')}</p:notes>`,
    })
    const after = edited(
      file,
      { at: '第 1 张 › 标题 1', from: '5 分钟', to: '8 分钟' },
      { at: '第 1 张 › 表格 1!A1', from: '450', to: '500' },
      { at: '第 1 张 › 备注', from: '照片', to: '数字' },
    )
    expect(said(after)).toEqual([
      '第 1 张 | slide',
      '第 1 张 › 标题 1 | 少等 8 分钟',
      '第 1 张 › 标题 1 | 第二行',
      '第 1 张 › 表格 1!A1 | 500万',
      '第 1 张 › 备注 | 先讲数字',
    ])
  })

  it.each<[string, Edit, string]>([
    ['it is not there', { at: '第 1 段', from: '丁', to: '' }, 'not-found'],
    ['the place is not there', { at: '第 9 段', from: '甲', to: '' }, 'not-found'],
    ['nothing is looked for', { at: '第 1 段', from: ' ', to: '' }, 'not-found'],
    ['it is there more than once', { at: '第 1 段', from: '甲', to: '' }, 'more-than-once'],
    ['a tab stands in it', { at: '第 1 段', from: '乙 丙', to: '' }, 'not-found'],
    ['the new one breaks the line', { at: '第 1 段', from: '乙', to: '一\n二' }, 'not-writable'],
    ['it is a cell that is given', { at: '第 1 段', value: 1 }, 'other-kind'],
  ])('is not changed when %s', (_, edit, why) => {
    const body = `<w:p>${run('甲甲乙')}<w:r><w:tab/></w:r>${run('丙')}</w:p>`
    expect(refusal(document(body), edit)).toEqual([{ at: edit.at, why }])
  })

  it('is not changed where two changes meet', () => {
    const file = document(paragraph('甲乙丙'))
    expect(
      refusal(
        file,
        { at: '第 1 段', from: '甲乙', to: '' },
        { at: '第 1 段', from: '乙丙', to: '' },
      ),
    ).toEqual([{ at: '第 1 段', why: 'twice' }])
  })
})

it('writes a package any program can walk through: each part where the directory says, as long as it says', () => {
  const after = edited(workbook([['表', sheetXml([['甲']])]], KEPT), { at: '表!A1', value: '乙' })
  const view = new DataView(after.buffer, after.byteOffset, after.byteLength)
  const end = after.length - 22
  expect(view.getUint32(end, true)).toBe(0x06054b50)
  const [count, size, start] = [
    view.getUint16(end + 10, true),
    view.getUint32(end + 12, true),
    view.getUint32(end + 16, true),
  ]
  expect(view.getUint16(end + 8, true)).toBe(count)
  expect(start + size).toBe(end)
  let [at, next] = [start, 0]
  for (let part = 0; part < count; part += 1) {
    const local = view.getUint32(at + 42, true)
    expect(local).toBe(next)
    expect(view.getUint32(local, true)).toBe(0x04034b50)
    const name = view.getUint16(at + 28, true)
    expect(after.slice(local + 4, local + 28)).toEqual(after.slice(at + 6, at + 30))
    expect(after.slice(local + 30, local + 30 + name)).toEqual(after.slice(at + 46, at + 46 + name))
    next = local + 30 + name + view.getUint32(at + 20, true)
    at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  expect([at, next]).toEqual([end, start])
})

it('changes no file that cannot be read', () => {
  expect(editOffice(new Uint8Array(9), [], LIMITS)).toBe('damaged')
  expect(editOffice(document('<w:p>'), [{ at: '第 1 段', from: '甲', to: '' }], LIMITS)).toBe(
    'damaged',
  )
})
