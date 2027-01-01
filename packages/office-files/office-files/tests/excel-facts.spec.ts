import { expect, it } from 'vitest'
import { relations, sheetXml, workbook, type Parts } from '@omne-harness/office-files/testing'
import { workbookFacts } from '../src/excel-facts.ts'
import { isSameContent } from '../src/facts.ts'
import { EVERYTHING, meantBy } from '../src/meant.ts'
import { openPackage } from '../src/package.ts'
import { LIMITS } from './said.ts'

const factsOf = (bytes: Uint8Array) => {
  const pack = openPackage(bytes, LIMITS)
  if (typeof pack === 'string') throw new Error(pack)
  return workbookFacts(pack)
}
const thingsOf = (after: string, parts: Parts = {}, before = '') =>
  factsOf(
    workbook(
      [['表', sheetXml([[1]], after).replace('<sheetData>', `${before}<sheetData>`)]],
      parts,
    ),
  ).things.map(({ at, what, said }) => [at, what, said])
const SHEET = ['表', 'sheet', 'visible']

it('tells of a sheet all that is set for it, in one way however it is written', () => {
  const styles = {
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['y', 'styles', 'styles.xml'],
    ),
    'xl/styles.xml':
      '<styleSheet><dxfs><dxf><font><i/></font></dxf><dxf><font><b/></font></dxf></dxfs></styleSheet>',
    'xl/worksheets/_rels/sheet1.xml.rels': relations([
      'l',
      'hyperlink',
      'http://a.invalid/',
      'External',
    ]),
  }
  const before =
    '<sheetViews><sheetView><pane ySplit="2.0" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="2" max="3" hidden="1"/><col min="4" max="4" hidden="true"/><col min="7" max="7" hidden="0"/></cols>'
  const after = [
    '<sheetProtection sheet="1" password="AB"/><autoFilter ref="A1:C9" xr:uid="{1}"/>',
    '<mergeCells><mergeCell ref="A6:B6"/></mergeCells>',
    '<conditionalFormatting sqref="B2  A1"><cfRule type="cellIs" dxfId="1" priority="7" stopIfTrue="0"><formula>5</formula></cfRule></conditionalFormatting>',
    '<conditionalFormatting sqref="A1 B2"><cfRule type="aboveAverage" priority="1"/></conditionalFormatting>',
    '<dataValidations><dataValidation type="list" allowBlank="true" showErrorMessage="false" sqref="C1"><formula1>"是,否"</formula1></dataValidation></dataValidations>',
    '<hyperlinks><hyperlink ref="A1" r:id="l" location="二"/><hyperlink ref="A2" location="表!B1"/></hyperlinks>',
    '<headerFooter><oddHeader>&amp;L 内部</oddHeader><oddFooter></oddFooter><evenFooter>第 &amp;P 页</evenFooter></headerFooter>',
    '<extLst><ext><x14:sparklineGroups><x14:sparklineGroup type="column"><xm:f>表!A1:A3</xm:f></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>',
  ].join('')
  const rule = (inside: string) => `<conditionalFormatting sqref="A1 B2"><cfRule ${inside}</></>`
  expect(thingsOf(after, styles, before)).toEqual(
    [
      SHEET,
      ['表!A6:B6', 'merged cells', ''],
      ['表!A1', 'link', 'http://a.invalid/#二'],
      ['表!A2', 'link', '表!B1'],
      ['表!B:D', 'hidden columns', ''],
      [
        '表!C1',
        'allowed values',
        '<dataValidation allowBlank="1" sqref="C1" type="list"><formula1>"是,否"</></>',
      ],
      [
        '表!A1,B2',
        'conditional format',
        rule('dxfId="<dxf><font><b></></></>" type="cellIs"><formula>5</>') +
          rule('type="aboveAverage">'),
      ],
      ['表 › 页眉', 'header or footer', '<oddHeader>&L内部</>'],
      ['表 › 页脚', 'header or footer', '<evenFooter>第&P页</>'],
      ['表 › 冻结的窗格', 'frozen panes', '<pane state="frozen" ySplit="2"></>'],
      ['表 › 筛选', 'filter', '<autoFilter ref="A1:C9"></>'],
      ['表 › 保护', 'protection', '<sheetProtection sheet="1"></>'],
      ['表 › 迷你图', 'sparklines', '<sparklineGroup type="column"><f>表!A1:A3</></>'],
    ].map(([at, what, said]) => [
      at,
      what,
      said!.replaceAll(
        'dxfId="<dxf><font><b></></></>"',
        `dxfId=${JSON.stringify('<dxf><font><b></></></>')}`,
      ),
    ]),
  )
})

it('tells of what hangs on a sheet by what it is, and not of what only programs need', () => {
  const parts: Parts = {
    'xl/worksheets/_rels/sheet1.xml.rels': relations(
      ['d', 'drawing', '../d.xml'],
      ['c', 'comments', '../c.xml'],
      ['v', 'vmlDrawing', '../v.vml'],
      ['t', 'table', '../t.xml'],
      ['p', 'pivotTable', '../p.xml'],
      ['r', 'printerSettings', '../r.bin'],
      ['o', 'oleObject', '../o.bin'],
      ['x', 'image', 'http://a.invalid/', 'External'],
    ),
    'xl/d.xml':
      '<xdr:wsDr><xdr:oneCellAnchor><xdr:pic><xdr:cNvPr id="2" name="图"/><a:blip r:embed="i"/><a:ln><a:prstDash val="solid"/></a:ln></xdr:pic><xdr:clientData/></xdr:oneCellAnchor><xdr:twoCellAnchor><xdr:sp macro=""><a:t>框</a:t></xdr:sp></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:pic><a:blip r:link="w"/></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>',
    'xl/_rels/d.xml.rels': relations(
      ['i', 'image', 'i.png'],
      ['w', 'image', 'http://a.invalid/b.png', 'External'],
    ),
    'xl/i.png': '123456789',
    'xl/c.xml':
      '<comments><authors><author>陈</author></authors><comment ref="B2"><text><r><t>含 </t></r><r><t> 税</t></r></text></comment></comments>',
    'xl/v.vml': '<xml><x:ClientData ObjectType="Note"/><x:ClientData ObjectType="Button"/></xml>',
    'xl/t.xml':
      '<table id="9" name="单" displayName="单" ref="A1:B5" headerRowCount="1" totalsRowShown="0"><autoFilter ref="A1:B5"/><tableColumns><tableColumn id="1" name="价"/></tableColumns><tableStyleInfo name="S"/></table>',
    'xl/p.xml':
      '<pivotTableDefinition name="透" cacheId="3" rowGrandTotals="0"><location ref="A3:B9"/><pivotFields><pivotField axis="axisRow"><items><item/></items></pivotField></pivotFields><dataFields><dataField name="和" fld="1" subtotal="sum"/></dataFields></pivotTableDefinition>',
    'xl/r.bin': '打印机',
    'xl/o.bin': '123456789',
  }
  const image = '9:3421780262'
  expect(thingsOf('', parts)).toEqual([
    SHEET,
    ['表 › 图片 1', '图片', `<oneCellAnchor><pic><blip embed="${image}"></></></>`],
    ['表 › 文本框 1', '文本框', '<twoCellAnchor><sp><t>框</></></>'],
    ['表 › 图片 2', '图片', '<twoCellAnchor><pic><blip link="http://a.invalid/b.png"></></></>'],
    ['表!B2', 'comment', '含 税'],
    ['表 › 控件 1', 'control', 'ObjectType="Button"'],
    [
      '表 › 表格 单',
      'table',
      '<table displayName="单" name="单" ref="A1:B5"><tableColumns><tableColumn name="价"></></></>',
    ],
    [
      '表 › 透视表 透',
      'pivotTable',
      '<pivotTableDefinition name="透"><location ref="A3:B9"></><pivotFields><pivotField axis="axisRow"></></><dataFields><dataField fld="1" name="和"></></></>',
    ],
    ['表 › oleObject', 'oleObject', image],
  ])
})

it('counts the boxes of a drawing as reading does, where a group holds two and a line holds none', () => {
  const anchor = (inside: string) => `<twoCellAnchor>${inside}</twoCellAnchor>`
  const box = (said: string) => `<sp><txBody><p><r><t>${said}</t></r></p></txBody></sp>`
  const drawn = [
    box('甲'),
    `<grpSp>${box('乙')}${box('丙')}</grpSp>`,
    box(' '),
    '<cxnSp/>',
    box('丁'),
  ]
  const bytes = {
    'xl/worksheets/_rels/sheet1.xml.rels': relations(['d', 'drawing', '../d.xml']),
    'xl/d.xml': `<wsDr>${drawn.map(anchor).join('')}</wsDr>`,
  }
  expect(
    thingsOf('', bytes)
      .slice(1)
      .map(([at]) => at),
  ).toEqual(['表 › 文本框 1', '表 › 文本框 2', '表 › 形状 1', '表 › 形状 2', '表 › 文本框 4'])
})

it('tells of a cell its content, the value kept beside a formula and how it looks', () => {
  const texts =
    '<sst><si><t>平</t></si><si><r><t>半</t></r><r><rPr><b/></rPr><t>粗</t></r><rPh><t>x</t></rPh></si></sst>'
  const styles =
    '<styleSheet><fonts><font/><font><b/></font></fonts><cellXfs><xf/><xf numFmtId="14"/><xf fontId="1"/></cellXfs></styleSheet>'
  const cell = (at: string, inside: string, more = '') => `<c r="${at}"${more}>${inside}</c>`
  const row = [
    cell('A1', '<v>0</v>', ' t="s"'),
    cell('B1', '<v>1</v>', ' t="s"'),
    cell('C1', '<v>1.50</v>'),
    cell('D1', '<v>45000</v>', ' s="1"'),
    cell('E1', '<v>1</v>', ' t="b"'),
    cell('F1', '<f>A1 &amp; " x"</f><v></v>', ' t="str"'),
    cell('G1', '<f t="array" ref="G1:G2">A1:A2</f><v>#N/A</v>', ' t="e"'),
    cell('H1', '', ' s="2"'),
    cell('I1', ''),
  ].join('')
  const merged =
    '<row r="3"><c r="A3" s="2"><v>1</v></c><c r="B3" s="2"/><c r="C3" s="2"><v>2</v></c></row>'
  const source = `<worksheet><sheetData><row r="1">${row}</row>${merged}</sheetData><mergeCells><mergeCell ref="A3:C3"/></mergeCells></worksheet>`
  const { cells } = factsOf(
    workbook([['表', source]], {
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['t', 'sharedStrings', 'sharedStrings.xml'],
        ['y', 'styles', 'styles.xml'],
      ),
      'xl/sharedStrings.xml': texts,
      'xl/styles.xml': styles,
    }),
  ).sheets[0]!
  const fact = (at: string) => cells.get(at)!
  expect([...cells].map(([at, { content, stored }]) => [at, content, stored])).toEqual([
    ['A1', 's:平', undefined],
    ['B1', 's:半粗', undefined],
    ['C1', 'n:1.5', undefined],
    ['D1', 'd:45000', undefined],
    ['E1', 'b:1', undefined],
    ['F1', '=A1&" x"', ''],
    ['G1', '={A1:A2} over G1:G2', 'e:#N/A'],
    ['H1', '', undefined],
    ['A3', 'n:1', undefined],
    ['C3', 'n:2', undefined],
  ])
  expect(fact('A1').looks).toBe(fact('C1').looks)
  expect(fact('B1').looks).toBe(
    `${fact('A1').looks}<si><r><t>半</></><r><rPr><b></></><t>粗</></></>`,
  )
  expect(fact('H1').looks).not.toBe(fact('C1').looks)
  expect(fact('C3').looks).toBe('')
})

it('tells of a workbook its names, its macros and the parts nobody reads, and of links to others where they lead', () => {
  const parts: Parts = {
    'xl/workbook.xml':
      '<workbook><sheets><sheet name="表" r:id="s0" state="hidden"/></sheets><definedNames><definedName name="税率"> 表!$A$1 </definedName></definedNames></workbook>',
    'xl/_rels/workbook.xml.rels': relations(
      ['s0', 'worksheet', 'worksheets/sheet1.xml'],
      ['m', 'vbaProject', 'm.bin'],
      ['e', 'externalLink', 'e.xml'],
      ['x', 'xmlMaps', 'x.xml'],
      ['c', 'calcChain', 'calcChain.xml'],
      ['h', 'theme', 'theme.xml'],
    ),
    'xl/m.bin': '123456789',
    'xl/e.xml':
      '<externalLink><externalBook r:id="b"><sheetNames><sheetName val="远"/></sheetNames><sheetDataSet><v>7</v></sheetDataSet></externalBook></externalLink>',
    'xl/_rels/e.xml.rels': relations(['b', 'externalLinkPath', 'file:///别的.xlsx', 'External']),
    'xl/x.xml': '<MapInfo b="2" a="1"/>',
    'xl/calcChain.xml': '<calcChain/>',
  }
  expect(thingsOf('', parts)).toEqual([
    ['税率', 'name', '表!$A$1'],
    [
      'xl/e.xml',
      'externalLink',
      'file:///别的.xlsx <externalLink><externalBook><sheetNames><sheetName val="远"></></></></>',
    ],
    ['xl/x.xml', 'xmlMaps', '<MapInfo a="1" b="2"></>'],
    ['宏', 'macros', '9:3421780262'],
    ['表', 'sheet', 'hidden'],
  ])
})

it.each([
  ['n:2.2999999999999998', 'n:2.3', true],
  ['n:1000000', 'n:1000000.0001', false],
  ['n:-5', 'n:5', false],
  ['n:0', 'n:0.00000001', false],
  ['d:45000.64604166', 'd:45000.64604165509', true],
  ['d:45000.5', 'd:45000.50001', false],
  ['n:45000', 'd:45000', true],
  ['n:1', 's:1', false],
  ['s:1', 's:1.0', false],
  ['b:1', 'n:1', false],
  ['', 'n:0', false],
  ['=A1', '=A1', true],
  ['=A1', '=A2', false],
])('takes %s and %s for the same: %s', (one, other, isSame) => {
  expect(isSameContent(one, other)).toBe(isSame)
  expect(isSameContent(other, one)).toBe(isSame)
})

it.each<[written: string, cells: string, rows: boolean, columns: boolean]>([
  ['表', 'A1 B2 C3 AA10', true, true],
  [EVERYTHING, 'A1 B2 C3 AA10', true, true],
  ['表!B2', 'B2', false, false],
  ['表!$A$1:C3', 'A1 B2 C3', true, false],
  ['表!AA10:AB12', 'AA10', false, false],
  ['表!2:3', 'B2 C3', true, true],
  ['表!AA:AB', 'AA10', true, false],
  ['表!B', '', false, false],
  ['表!B2x', '', false, false],
  ['别的!A1:Z99', '', false, false],
  ['B2', '', false, false],
])('covers with %s the cells %s', (written, cells, rows, columns) => {
  const meant = meantBy([written])
  const all = ['A1', 'B2', 'C3', 'AA10'].filter(place => meant.cell('表', place))
  expect(all.join(' ')).toBe(cells)
  expect(meant.lines('表', [1, 3, 16_384, 4])).toBe(rows)
  expect(meant.lines('表', [3, 1, 3, 1_048_576])).toBe(columns || written === '表!$A$1:C3')
  expect(meant.sheet('表')).toBe(written === '表' || written === EVERYTHING)
})

it.each<[what: string, at: string, written: string, old: boolean, added: boolean]>([
  ['link', '表!B2', '表!A1:C3', true, true],
  ['conditional format', '表!B2,AA10', '表!A1:C3', false, false],
  ['conditional format', '表!B2:B3,C1', '表!A1:C3', true, true],
  ['allowed values', '表!B2', '表', true, true],
  ['hidden rows', '表!3:4', '表', true, true],
  ['hidden rows', '表!3:4', '表!A3:B4', false, false],
  ['hidden rows', '表!3:4', '表!3:4', true, true],
  ['frozen panes', '表 › 冻结的窗格', '表', true, true],
  ['comment', '表!B2', '表!A1:C3', false, true],
  ['comment', '表!B2', '表', false, true],
  ['comment', '表!B2', '表!B2', true, true],
  ['图表', '表 › 图表 1', '表', false, true],
  ['图表', '表 › 图表 1', EVERYTHING, false, true],
  ['图表', '表 › 图表 1', '表!A1:C3', false, false],
  ['图表', '表 › 图表 1', '表 › 图表 1', true, true],
  ['name', '税率', '税率', true, true],
  ['name', '税率', '表', false, false],
  ['macros', '宏', '宏', false, false],
])(
  'lets a %s at %s go with %s: what was there %s, what is added %s',
  (what, at, written, old, added) => {
    const meant = meantBy([written])
    expect([
      meant.thing({ at, what, said: '' }, false),
      meant.thing({ at, what, said: '' }, true),
    ]).toEqual([old, added])
  },
)
