import { expect, it } from 'vitest'
import { relations, sheetXml, workbook } from '@omne-harness/office-files/testing'
import { read, said } from './said.ts'

it('tells each row at its cells, and each formula with the value the file keeps', () => {
  const rows = [
    ['项目', '单价', '数量', '金额'],
    ['装修', 280_000, 1, { f: 'B2*C2', v: 280_000 }],
    ['', '', '', { f: 'SUM(D2:D2)' }],
  ]
  expect(said(workbook([['预算', sheetXml(rows)]]))).toEqual([
    '预算 | sheet',
    '预算!A1:D1 | 项目 | 单价 | 数量 | 金额',
    '预算!A2:D2 | 装修 | 280000 | 1 | 280000',
    '预算!D2 | =B2*C2 → 280000',
    '预算!D3 | ',
    '预算!D3 | =SUM(D2:D2) → no value is stored',
  ])
})

it('writes a date, a time and a share as a person sees them, by the format of the cell', () => {
  const styles =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;"/></numFmts><cellStyleXfs><xf numFmtId="9"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="20"/><xf numFmtId="10"/></cellXfs></styleSheet>'
  const cells = ['46300', '46300', '46300', '0.5', '0.125'].map(
    (value, style) => `<c r="${'ABCDE'[style]!}1" s="${String(style)}"><v>${value}</v></c>`,
  )
  const parts = {
    'xl/styles.xml': styles,
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['s', 'styles', 'styles.xml'],
    ),
  }
  const [, row] = said(
    workbook(
      [['表', `<worksheet><sheetData><row r="1">${cells.join('')}</row></sheetData></worksheet>`]],
      parts,
    ),
  )
  expect(row).toBe('表!A1:E1 | 46300 | 2026-10-05 | 2026-10-05 | 12:00:00 | 12.5%')
})

it('names what is hidden, merged, chosen from a list and commented', () => {
  const sheet = `<worksheet><cols><col min="2" max="3" hidden="1"/></cols><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2" hidden="1"><c r="A2"><v>2</v></c></row></sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells><dataValidations><dataValidation type="list" sqref="C1"><formula1>"是,否"</formula1></dataValidation></dataValidations></worksheet>`
  const parts = {
    'xl/worksheets/_rels/sheet1.xml.rels': relations(['c', 'comments', '../comments1.xml']),
    'xl/comments1.xml':
      '<comments><commentList><comment ref="A1"><text><r><t>查过</t></r></text></comment></commentList></comments>',
  }
  expect(said(workbook([['表', sheet]], parts))).toEqual([
    '表 | sheet merged A1:B1; hidden rows 2; hidden columns B:C',
    '表!A1 | 1',
    '表!A2 | 2',
    '表!C1 | choose one of "是,否"',
    '表!A1 | comment: 查过',
  ])
})

it('tells a chart by its kind, its title and its numbers, and counts what it does not read', () => {
  const chart =
    '<c:chartSpace><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>利润</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:cat><c:strRef><c:f>表!A2:A5</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>表!B2:B5</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>'
  const parts = {
    'xl/worksheets/_rels/sheet1.xml.rels': relations(['d', 'drawing', '../drawings/drawing1.xml']),
    'xl/drawings/drawing1.xml':
      '<xdr:wsDr><xdr:graphicFrame><c:chart r:id="c"/></xdr:graphicFrame><xdr:pic/></xdr:wsDr>',
    'xl/drawings/_rels/drawing1.xml.rels': relations(
      ['c', 'chart', '../charts/chart1.xml'],
      ['p', 'image', '../media/image1.png'],
    ),
    'xl/charts/chart1.xml': chart,
  }
  const file = workbook([['表', sheetXml([[1]])]], parts)
  expect(said(file).at(-1)).toBe('表 › 图表 1 | chart (bar) "利润" of 表!B2:B5')
  expect(read(file).unread).toEqual([{ what: 'pictures', count: 1 }])
})

it('takes a format written out as General for the plain number it is, as LibreOffice saves it', () => {
  const styles =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="General"/><numFmt numFmtId="165" formatCode="0.00E+00"/></numFmts><cellXfs><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>'
  const parts = {
    'xl/styles.xml': styles,
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['s', 'styles', 'styles.xml'],
    ),
  }
  const cells = '<c r="A1" s="0"><v>1000</v></c><c r="B1" s="1"><v>1000</v></c>'
  const sheet = `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`
  expect(said(workbook([['表', sheet]], parts))[1]).toBe('表!A1:B1 | 1000 | 1000')
})

it('writes a clock that hides its date with the date, and hours that add up as hours', () => {
  const styles =
    '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[h]:mm"/></numFmts><cellXfs><xf numFmtId="20"/><xf numFmtId="164"/><xf numFmtId="46"/></cellXfs></styleSheet>'
  const parts = {
    'xl/styles.xml': styles,
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['s', 'styles', 'styles.xml'],
    ),
  }
  const cells =
    '<c r="A1" s="0"><v>42213.3125</v></c><c r="B1" s="1"><v>1.5</v></c><c r="C1" s="2"><v>0.0625</v></c>'
  const sheet = `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`
  expect(said(workbook([['表', sheet]], parts))[1]).toBe(
    '表!A1:C1 | 2015-07-28 07:30:00 | 36:00:00 | 1:30:00',
  )
})

it('tells the choices that come from another sheet, which Excel writes in a form of their own', () => {
  const newer =
    '<extLst><ext><x14:dataValidations><x14:dataValidation type="list"><x14:formula1><xm:f>选项!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>B2:B9</xm:sqref></x14:dataValidation><x14:dataValidation type="whole"><x14:formula1><xm:f>1</xm:f></x14:formula1><xm:sqref>C2</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>'
  expect(said(workbook([['表', sheetXml([['状态']], newer)]])).slice(2)).toEqual([
    '表!B2:B9 | choose one of 选项!$A$1:$A$3',
  ])
})
