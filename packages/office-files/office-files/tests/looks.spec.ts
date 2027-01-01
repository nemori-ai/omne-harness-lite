import { expect, it } from 'vitest'
import { relations, workbook } from '@omne-harness/office-files/testing'
import { workbookFacts } from '../src/excel-facts.ts'
import { openPackage } from '../src/package.ts'
import { LIMITS } from './said.ts'

const styles = (xf: string, { font = '<sz val="11"/>', border = '', codes = '' } = {}) =>
  `<styleSheet><numFmts>${codes}</numFmts><fonts><font><sz val="11"/></font><font>${font}</font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill></fills><borders><border><left/><right/></border><border>${border}</border></borders><cellStyleXfs><xf numFmtId="9"/></cellStyleXfs><cellXfs><xf/>${xf}</cellXfs></styleSheet>`
function looks(source: string, style = 1): string {
  const pack = openPackage(
    workbook(
      [
        [
          '表',
          `<worksheet><sheetData><row><c s="${String(style)}"><v>1</v></c></row></sheetData></worksheet>`,
        ],
      ],
      {
        'xl/_rels/workbook.xml.rels': relations(
          ['s0', 'worksheet', 'worksheets/sheet1.xml'],
          ['y', 'styles', 'styles.xml'],
        ),
        'xl/styles.xml': source,
      },
    ),
    LIMITS,
  )
  if (typeof pack === 'string') throw new Error(pack)
  return workbookFacts(pack).sheets[0]!.cells.get('A1')!.looks
}
const PLAIN = looks(styles('<xf/>'))
const font = (inside: string) => looks(styles('<xf fontId="1"/>', { font: inside }))

it.each([
  [
    'a style that says every default',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyFont="0"><alignment horizontal="general" vertical="bottom" wrapText="0"/><protection locked="1" hidden="0"/></xf>',
  ],
  ['another font and border that look the same', '<xf fontId="1" borderId="1"/>'],
])('looks plain: %s', (_, xf) => {
  const same = {
    font: '<b val="0"/><i val="false"/><sz val="11.0"/><family val="2"/><u val="none"/>',
    border: '<left/><top style="none"/>',
  }
  expect(looks(styles(xf, same))).toBe(PLAIN)
})

it.each([
  ['bold', '<xf fontId="1"/>', { font: '<b/><sz val="11"/>' }],
  ['a size', '<xf fontId="1"/>', { font: '<sz val="12"/>' }],
  ['a fill', '<xf fillId="1"/>', {}],
  ['a frame', '<xf borderId="1"/>', { border: '<left style="thin"/>' }],
  ['a percent', '<xf numFmtId="9"/>', {}],
  [
    'a format of its own',
    '<xf numFmtId="170"/>',
    { codes: '<numFmt numFmtId="170" formatCode="0.0&quot;万&quot;"/>' },
  ],
  ['a place in the cell', '<xf><alignment horizontal="center"/></xf>', {}],
  ['being open to changes', '<xf><protection locked="0"/></xf>', {}],
])('looks another way for %s', (_, xf, more) => {
  expect(looks(styles(xf, more))).not.toBe(PLAIN)
})

it('is one look by whatever number, order and words it is written', () => {
  const one = looks(styles('<xf numFmtId="9" fontId="1"/>', { font: '<b/><u/><sz val="12"/>' }))
  const more = {
    font: '<sz val="12.0"/><u val="single"/><b val="true"/>',
    codes: '<numFmt numFmtId="171" formatCode="0%"/>',
  }
  expect(looks(styles('<xf/><xf numFmtId="171" fontId="1"/>', more), 2)).toBe(one)
  expect(font('<b/>')).not.toBe(font('<i/>'))
  expect(font('<u val="double"/>')).not.toBe(font('<u/>'))
})
