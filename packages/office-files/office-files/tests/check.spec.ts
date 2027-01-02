import { checkOffice, compareOffice, type CheckName } from '@omne-harness/office-files'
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
import { describe, expect, it } from 'vitest'
import { LIMITS } from './said.ts'

const checked = (bytes: Uint8Array, required?: readonly string[]) =>
  checkOffice({ bytes, ...(required !== undefined && { required }) }, LIMITS)
/** What one check answered: each finding in a line, or why it was not made. */
function answer(name: CheckName, bytes: Uint8Array, required?: readonly string[]) {
  const check = checked(bytes, required).checks.find(each => each.name === name)!
  return 'found' in check ? check.found.map(({ at, says }) => `${at}: ${says}`) : check.unchecked
}
const sheet = (...rows: MadeCell[][]) => workbook([['表', sheetXml(rows)]])
const text = (...said: string[]) => document(said.map(each => paragraph(each)).join(''))

describe('a check of a file', () => {
  it.each([
    ['word', text('付款三十天')],
    ['excel', sheet(['付款', 30])],
    ['powerpoint', slides([shape('标题 1', '付款')])],
  ] as const)('finds nothing wrong with a plain file: %s', (kind, bytes) => {
    const { checks, ...about } = checked(bytes, ['付款'])
    expect(about).toEqual({ kind })
    const onlyExcel = kind === 'excel' ? [] : checks.filter(each => 'unchecked' in each)
    expect(onlyExcel.map(({ name }) => name)).toEqual(
      kind === 'excel'
        ? []
        : ['formula-errors', 'not-calculated', 'numbers-among-formulas', 'hidden', 'outside-links'],
    )
    for (const each of checks) if ('found' in each) expect(each.found, each.name).toEqual([])
  })

  it('answers each check with what it could not look for when the file cannot be opened', () => {
    const { kind, checks } = checked(new Uint8Array(30))
    expect(kind).toBeUndefined()
    expect(checks[0]).toEqual({
      name: 'opens',
      weight: 'trouble',
      found: [{ at: '', says: 'it is no whole package' }],
    })
    expect(new Set(checks.slice(1).map(each => 'unchecked' in each && each.unchecked))).toEqual(
      new Set(['the file cannot be opened']),
    )
  })

  it('has looked for nothing in a file that is locked or says too much', () => {
    const locked = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])
    const open = checkOffice({ bytes: text('很长很长的话') }, { ...LIMITS, saidCharacters: 3 })
    expect(open.checks.slice(1).every(each => 'unchecked' in each)).toBe(true)
    expect(checked(locked).checks.some(each => 'found' in each && each.name !== 'opens')).toBe(
      false,
    )
  })

  it('finds a part that is pointed at and not there', () => {
    const bytes = document(paragraph('字'), {}, [['p', 'header', 'header1.xml']])
    expect(answer('opens', bytes)).toEqual([': word/document.xml: word/header1.xml is missing'])
  })

  it.each([
    ['rows out of order', '<row r="2"/><row r="1"/>', 'rows out of order'],
    ['a cell in no row', '<row r="1"/><c r="A2"/>', 'a cell outside a row'],
    ['a row in a row', '<row r="1"><row r="2"/></row>', 'rows out of order'],
  ])('finds a sheet that no program opens: %s', (_, inside, fault) => {
    const sheetOf = `<worksheet><sheetData>${inside}</sheetData></worksheet>`
    expect(answer('opens', workbook([['表', sheetOf]]))).toEqual([
      `: xl/worksheets/sheet1.xml: ${fault}`,
    ])
  })

  it('finds a part that is no document, and one the whole file points at', () => {
    const torn = document(paragraph('字'), { 'word/theme.xml': '<a><b></a>' })
    expect(answer('opens', torn)).toEqual([expect.stringMatching(/^: word\/theme\.xml: /u)])
    const lost = document(paragraph('字'), {
      '_rels/.rels': relations(
        ['rId1', 'officeDocument', 'word/document.xml'],
        ['rId2', 'core-properties', 'docProps/core.xml'],
      ),
    })
    expect(answer('opens', lost)).toEqual([': the file: docProps/core.xml is missing'])
  })

  it('takes the rows a control is placed by for no rows of the table', () => {
    const control =
      '<controls><control><anchor><from><xdr:row>7</xdr:row></from><to><xdr:row>3</xdr:row></to></anchor></control></controls>'
    expect(answer('opens', workbook([['表', sheetXml([['字']], control)]]))).toEqual([])
  })
})

describe('a check of a workbook', () => {
  it('finds formulas that went wrong and those without a value, each with where it stands', () => {
    const bytes = workbook([
      [
        '表',
        '<worksheet><sheetData>' +
          '<row r="1"><c r="A1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="B1" t="e"><f>2/0</f><v>#DIV/0!</v></c></row>' +
          '<row r="2"><c r="A2" t="e"><f>3/0</f><v>#DIV/0!</v></c><c r="B2" t="e"><f>4/0</f><v>#DIV/0!</v></c><c r="C2" t="e"><v>#REF!</v></c></row>' +
          '<row r="3"><c r="A3"><f>1+1</f></c></row><row r="4"><c r="A4"><f>1+2</f></c></row>' +
          '</sheetData></worksheet>',
      ],
    ])
    expect(answer('formula-errors', bytes)).toEqual([
      '表!A1:B2: #DIV/0!: it divides by nothing',
      '表!C2: #REF!: it points at cells that are gone',
    ])
    expect(answer('not-calculated', bytes)).toEqual(['表!A3:A4: no value is stored'])
  })

  it.each<[string, MadeCell[], string[]]>([
    ['one', [1, { f: 'A2*2', v: 2 }, 5, { f: 'A4*2', v: 8 }], ['B3']],
    ['three', [1, { f: 'A2*2', v: 2 }, 5, 6, 7, { f: 'A6*2', v: 8 }], ['B3:B5']],
    ['four are a table of their own', [1, { f: 'A2', v: 2 }, 5, 6, 7, 8, { f: 'A7', v: 8 }], []],
    ['another formula below', [1, { f: 'A2*2', v: 2 }, 5, { f: 'A4*3', v: 8 }], []],
    ['a word between', [1, { f: 'A2*2', v: 2 }, '小计', { f: 'A4*2', v: 8 }], []],
    ['none between', [1, { f: 'A2*2', v: 2 }, { f: 'A3*2', v: 8 }], []],
    ['none below', [1, { f: 'A2*2', v: 2 }, 5], []],
  ])('finds a number written over a formula: %s', (_, column, found) => {
    const bytes = sheet(...column.map((cell, row): MadeCell[] => [row + 1, cell]))
    expect(answer('numbers-among-formulas', bytes)).toEqual(
      found.map(
        at =>
          `表!${at}: a number between cells of one formula: right if it was given, wrong if it was written over`,
      ),
    )
  })

  it('finds what is hidden and what comes from another workbook', () => {
    const bytes = workbook(
      [
        [
          '表',
          '<worksheet><cols><col min="3" max="4" hidden="1"/></cols><sheetData><row r="1"><c r="A1"><f>[1]Sheet1!A1</f><v>1</v></c></row><row r="2" hidden="1"><c r="A2"><v>1</v></c></row></sheetData></worksheet>',
        ],
      ],
      {
        'xl/_rels/workbook.xml.rels': relations(
          ['s0', 'worksheet', 'worksheets/sheet1.xml'],
          ['e', 'externalLink', 'externalLinks/externalLink1.xml'],
        ),
        'xl/externalLinks/externalLink1.xml': '<externalLink/>',
        'xl/externalLinks/_rels/externalLink1.xml.rels': relations([
          'r',
          'externalLinkPath',
          '价目.xlsx',
          'External',
        ]),
        'xl/workbook.xml':
          '<workbook><sheets><sheet name="表" state="veryHidden" r:id="s0"/></sheets></workbook>',
      },
    )
    expect(answer('hidden', bytes)).toEqual([
      '表: hidden sheet',
      '表!2:2: hidden rows',
      '表!C:D: hidden columns',
    ])
    expect(answer('outside-links', bytes)).toEqual([
      ': linked with 价目.xlsx',
      '表!A1: takes from another workbook',
    ])
  })

  it('names what stands apart one by one, in the order of the rows', () => {
    const wrong = (at: string) => `<c r="${at}" t="e"><v>#N/A</v></c>`
    const rows = [1, 2, 3].map(
      row => `<row r="${String(row)}">${row === 2 ? wrong('C2') : wrong(`B${String(row)}`)}</row>`,
    )
    const bytes = workbook([
      ['表', `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`],
    ])
    expect(answer('formula-errors', bytes)).toEqual(
      ['B1', 'C2', 'B3'].map(at => `表!${at}: #N/A: it finds nothing`),
    )
  })

  it('finds functions and fonts that are not everywhere', () => {
    const styles =
      '<styleSheet><fonts><font><name val="ＭＳ Ｐゴシック"/></font><font><name val="方正小标宋"/></font></fonts></styleSheet>'
    const bytes = workbook(
      [
        [
          '表',
          sheetXml([
            [
              { f: '_xlfn.XLOOKUP(1,A:A,B:B)', v: 1 },
              { f: '_xlfn.XLOOKUP(2,A:A,B:B)', v: 1 },
            ],
          ]),
        ],
      ],
      {
        'xl/_rels/workbook.xml.rels': relations(
          ['s0', 'worksheet', 'worksheets/sheet1.xml'],
          ['st', 'styles', 'styles.xml'],
        ),
        'xl/styles.xml': styles,
      },
    )
    expect(answer('shown-otherwise', bytes)).toEqual([
      '表!A1: XLOOKUP: a function that older and other programs may not know',
      ': the font 方正小标宋, which not every computer has',
    ])
  })
})

describe('a check of what other programs do with a file', () => {
  const LISTED = '<p:notesMasterIdLst><p:notesMasterId r:id="nm"/></p:notesMasterIdLst>'
  const withNotes = (list: string, related = true) =>
    slides([shape('标题 1', '字')], {
      'ppt/presentation.xml': `<p:presentation><p:sldMasterIdLst/>${list}<p:sldIdLst><p:sldId r:id="s0"/></p:sldIdLst></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': relations(
        ['s0', 'slide', 'slides/slide1.xml'],
        ...(related ? [['nm', 'notesMaster', 'notesMasters/notesMaster1.xml'] as const] : []),
      ),
      ...(related && { 'ppt/notesMasters/notesMaster1.xml': '<p:notesMaster/>' }),
    })

  it('tells of a notes master that is not listed, and how to list it', () => {
    const [found, ...others] = answer('opens-elsewhere', withNotes(''))
    expect(others).toEqual([])
    expect(found).toContain(LISTED)
    expect(answer('opens-elsewhere', withNotes(LISTED))).toEqual([])
    expect(answer('opens-elsewhere', withNotes('', false))).toEqual([])
  })

  it('lets the missing line be put in without calling it a change', () => {
    const [base, now] = [withNotes(''), withNotes(LISTED)]
    expect(compareOffice({ base, now, isNew: false, meant: [], at: 0 }, LIMITS)).toEqual({
      kind: 'same',
      isToTheByte: false,
    })
  })

  const styled = (format: string, rows: string, more = '') =>
    workbook([['表 1', `<worksheet><sheetData>${rows}</sheetData>${more}</worksheet>`]], {
      'xl/_rels/workbook.xml.rels': relations(
        ['s0', 'worksheet', 'worksheets/sheet1.xml'],
        ['st', 'styles', 'styles.xml'],
      ),
      'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="${format}"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>`,
    })
  const month = (formula: string) =>
    `<row r="1"><c r="A1" s="1"><v>202612</v></c><c r="B1"><f>${formula}</f><v>1</v></c><c r="C1"><f>${formula}</f><v>1</v></c></row>`
  const MONTH = '0000&quot;-&quot;00'
  it.each([
    ['the number of a cell that shows words', MONTH, 'SUMIFS(D:D,E:E,"&lt;&gt;"&amp;$A$1)', true],
    ['the same, by the name of its sheet', MONTH, 'COUNTIF(E:E,"&gt;="&amp;\'表 1\'!A1)', true],
    ['a cell that shows its number', '#,##0', 'SUMIFS(D:D,E:E,"&lt;&gt;"&amp;$A$1)', false],
    ['a cell that is not joined', MONTH, 'SUMIFS(D:D,E:E,$A$1)', false],
    ['a cell of a sheet that is not there', MONTH, 'COUNTIF(E:E,"="&amp;没有!A1)', false],
    ['a cell with nothing in it', MONTH, 'COUNTIF(E:E,"="&amp;Z9)', false],
    ['another cell, whose name begins so', MONTH, 'SUMIFS(D:D,E:E,"&lt;&gt;"&amp;A12)', false],
  ])('tells of a condition joined from %s', (_, format, formula, isTold) => {
    const found = answer('shown-otherwise', styled(format, month(formula)))
    expect(found).toHaveLength(isTold ? 1 : 0)
    if (isTold) expect(found[0]).toMatch(/^表 1!B1: .*, in 2 formulas: Numbers compares/u)
  })

  it('looks for the joined cell in the sheet that is named, and passes over words', () => {
    const cell = (at: string, inside: string) =>
      `<worksheet><sheetData><row r="1"><c r="${at}" ${inside}</c></row></sheetData></worksheet>`
    const joined = cell('B1', '><f>COUNTIF(E:E,"&lt;&gt;"&amp;参数!$A$1)</f><v>1</v>')
    const both = (taken: string) =>
      workbook(
        [
          ['算', joined],
          ['参数', cell('A1', taken)],
        ],
        {
          'xl/_rels/workbook.xml.rels': relations(
            ['s0', 'worksheet', 'worksheets/sheet1.xml'],
            ['s1', 'worksheet', 'worksheets/sheet2.xml'],
            ['st', 'styles', 'styles.xml'],
          ),
          'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="170" formatCode="${MONTH}"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="170"/></cellXfs></styleSheet>`,
        },
      )
    const found = answer('shown-otherwise', both('s="1"><v>202612</v>'))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/^算!B1: "<>"&参数!\$A\$1: Numbers/u)
    const counted = both('s="1"><f>6*2</f><v>12</v>')
    expect(answer('shown-otherwise', counted)).toHaveLength(1)
    const words = both('s="1" t="inlineStr"><is><t>甲</t></is>')
    expect(answer('shown-otherwise', words)).toEqual([])
  })

  it('tells of colors that a formula decides, and not of those a value decides', () => {
    const rule = (type: string, area: string) =>
      `<conditionalFormatting sqref="${area}"><cfRule type="${type}"><formula>1</formula></cfRule></conditionalFormatting>`
    const rules = rule('cellIs', 'A1') + rule('expression', 'B2:C9') + rule('expression', 'D1')
    const found = answer('shown-otherwise', styled('0', '', rules))
    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/^表 1!B2:C9: colors .* 1 more place/u)
    expect(answer('shown-otherwise', styled('0', '', rule('cellIs', 'A1')))).toEqual([])
  })

  it('tells once of functions whose value stays as it was', () => {
    const one = (formula: string) =>
      sheet([
        { f: formula, v: 1 },
        { f: formula, v: 1 },
      ])
    expect(answer('shown-otherwise', one('TEXT(C1,"0%")'))).toEqual([
      '表!A1: TEXT and N: Numbers keeps the last value and calculates it no more',
    ])
    for (const other of ['IF(C1="TEXT(",1,2)', 'MIN(C1)', 'MYTEXT(C1)'])
      expect(answer('shown-otherwise', one(other))).toEqual([])
  })

  const point = (of: number) => `<c:dPt><c:idx val="${String(of)}"/></c:dPt>`
  const values = '<c:val><c:numCache><c:pt idx="0"/><c:pt idx="1"/></c:numCache></c:val>'
  const ser = (inside = '') => `<c:ser>${inside}${values}</c:ser>`
  const bars = (...all: string[]) => `<c:barChart>${all.join('')}</c:barChart>`
  const byHand = '<c:dLbls><c:dLbl><c:tx/></c:dLbl></c:dLbls>'
  it.each([
    ['one bar of two', bars(ser(point(0))), 'a bar with a color of its own'],
    ['bars beside another series', bars(ser(point(0) + point(1)), ser()), 'a bar with a color'],
    ['every bar of the only series', bars(ser(point(0) + point(1))), undefined],
    ['the parts of a pie', `<c:pieChart>${ser(point(0))}</c:pieChart>`, undefined],
    ['a label by hand', bars(ser(byHand)), 'labels written by hand'],
    ['a label of its own place', bars(ser('<c:dLbl><c:idx val="0"/></c:dLbl>')), undefined],
  ])('tells what Keynote does with %s', (_, plot, says) => {
    const chart = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="图 1"/></p:nvGraphicFramePr><c:chart r:id="c"/></p:graphicFrame>`
    const found = answer(
      'shown-otherwise',
      slides([chart], {
        'ppt/slides/_rels/slide1.xml.rels': relations(['c', 'chart', '../charts/c.xml']),
        'ppt/charts/c.xml': `<c:chartSpace><c:chart><c:plotArea>${plot}</c:plotArea></c:chart></c:chartSpace>`,
      }),
    )
    expect(found).toHaveLength(says === undefined ? 0 : 1)
    if (says !== undefined) expect(found[0]).toContain(`: ${says}`)
  })

  const numbered = (says: string, used: string, byStyle = '') =>
    document(
      `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${used}"/></w:numPr></w:pPr><w:r><w:t>押金</w:t></w:r></w:p>`,
      {
        'word/styles.xml': `<w:styles><w:style w:styleId="H1"><w:pPr><w:numPr><w:numId w:val="${byStyle}"/></w:numPr></w:pPr></w:style></w:styles>`,
        'word/numbering.xml': `<w:numbering><w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="chineseCounting"/><w:lvlText w:val="${says}"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="7"/></w:num></w:numbering>`,
      },
      [['nu', 'numbering', 'numbering.xml']],
    )
  it('tells of automatic numbers with words, where they are used', () => {
    expect(answer('shown-otherwise', numbered('第%1条', '3'))).toEqual([
      ': automatic numbers such as 第%1条: Pages shows the number without the words',
    ])
    expect(answer('shown-otherwise', numbered('（%1）', '3'))).toEqual([])
    expect(answer('shown-otherwise', numbered('第%1条', '4'))).toEqual([])
    expect(answer('shown-otherwise', numbered('第%1条', '4', '3'))).toHaveLength(1)
  })
})

describe('a check of what a file says', () => {
  it.each([
    ['甲方：XXXX', ['XXXX']],
    ['单击此处添加标题', ['单击此处添加标题']],
    ['Click to add title', ['Click to add title']],
    ['你好，{{姓名}}', ['{{姓名}}']],
    ['To [Your Name], and [Your Name]', ['[Your Name]']],
    ['编号 xxxx，数量 ××', ['xxxx', '××']],
    ['单价待填写，备注待补', ['待填写']],
    ['此处填写公司全称，勿删', ['此处填写公司全称']],
    ['请在此处插入图片', ['请在此处插入图片']],
    ['待定岗的人员；TBDX 型；XXL 码；尺寸 XX；3×4', []],
  ])('finds what was left to fill in: %s', (said, found) => {
    const all = found.map(each => `第 1 段: ${JSON.stringify(each)} is still there`)
    expect(answer('left-to-fill', text(said))).toEqual(all)
  })

  it.each([
    ['交付日期 TBD', ['TBD']],
    ['负责人：待定；备注待补', ['待定', '待补']],
    ['待定岗的人员；TBDX 型；待填写', []],
  ])('only tells of what is said to be open: %s', (said, found) => {
    const all = found.map(
      each =>
        `第 1 段: ${JSON.stringify(each)} stands there: right if nobody knows yet, wrong if it was forgotten`,
    )
    expect(answer('left-open', text(said))).toEqual(all)
  })

  it('does not call wrong what may well be meant', () => {
    const { checks } = checkOffice({ bytes: text('待定') }, LIMITS)
    expect(checks.filter(({ weight }) => weight === 'notice').map(({ name }) => name)).toEqual([
      'numbers-among-formulas',
      'hidden',
      'left-open',
      'numbers-disagree',
      'bare-charts',
      'shown-otherwise',
    ])
  })

  it('tells what has to be there and is nowhere, whatever blanks stand between', () => {
    const bytes = slides([shape('标题 1', '违约 责任', 'ＡＢＣ 公司')])
    expect(answer('missing', bytes, ['违约责任', 'abc公司', '争议解决'])).toEqual([
      ': "争议解决" is nowhere',
    ])
    expect(answer('missing', bytes)).toBe('nobody said what has to be there')
  })

  it.each([
    [
      ['合同总价为 450 万元', '合同总价：430 万元'],
      ['第 2 段: 合同总价 430 万元 here, 合同总价 450 万元 at 第 1 段'],
    ],
    [['合同总价为 1,450 元', '合同总价共 1450 元'], []],
    [['合同总价为 450 万元', '合同总价为 450 元'], []],
    [['首期付款：3', '首期付款：4'], []],
    [['税率为 6%，税率为 9%'], []],
    [
      ['Total cost: 450 USD', 'total cost: 430 USD'],
      ['第 2 段: total cost 430 USD here, Total cost 450 USD at 第 1 段'],
    ],
    [['1 Month rate: 2%', '3 Month rate: 3%'], []],
    [
      ['净利 = -3.25 万', '净利 = 3.25 万'],
      ['第 2 段: 净利 3.25 万 here, 净利 -3.25 万 at 第 1 段'],
    ],
    [
      ['人数：12人', '人数：15人', '人数：12 人'],
      ['第 2 段: 人数 15 人 here, 人数 12 人 at 第 1 段'],
    ],
  ])('finds one thing with two numbers: %j', (said, found) => {
    expect(answer('numbers-disagree', text(...said))).toEqual(found)
  })
})

describe('a check of charts and effects', () => {
  const series = (count: number) => '<c:ser><c:val/></c:ser>'.repeat(count)
  const axis = (inside = '') => `<c:valAx><c:delete val="0"/>${inside}</c:valAx>`
  const TITLE = '<c:title/>'
  const LEGEND = '<c:legend/>'
  const withChart = (chart: string) => {
    const sheetWith = sheetXml([['月', 1]], '<drawing r:id="d"/>')
    return workbook([['表', sheetWith]], {
      'xl/worksheets/_rels/sheet1.xml.rels': relations(['d', 'drawing', '../drawings/d.xml']),
      'xl/drawings/d.xml':
        '<xdr:wsDr><xdr:twoCellAnchor><xdr:graphicFrame><c:chart r:id="c"/></xdr:graphicFrame></xdr:twoCellAnchor></xdr:wsDr>',
      'xl/drawings/_rels/d.xml.rels': relations(['c', 'chart', '../charts/c.xml']),
      'xl/charts/c.xml': `<c:chartSpace><c:chart>${chart}</c:chart></c:chartSpace>`,
    })
  }
  const bar = (count: number, inside = '') =>
    `<c:plotArea><c:barChart>${series(count)}</c:barChart>${axis(inside)}</c:plotArea>`

  it.each<[string, string, string | undefined]>([
    ['all there', TITLE + bar(2, TITLE) + LEGEND, undefined],
    ['nothing there', bar(2), 'a title, the unit of its numbers, a legend'],
    ['one series, which names it', bar(1, TITLE), undefined],
    [
      'one series, and its name kept away',
      `<c:autoTitleDeleted val="1"/>${bar(1, TITLE)}`,
      'a title',
    ],
    ['percent on the axis', TITLE + bar(1, '<c:numFmt formatCode="0%"/>'), undefined],
    [
      'no axis shown',
      `${TITLE}<c:plotArea><c:barChart>${series(1)}</c:barChart><c:valAx><c:delete val="1"/></c:valAx></c:plotArea>`,
      undefined,
    ],
    ['a pie', `${TITLE}<c:plotArea><c:pieChart>${series(1)}</c:pieChart></c:plotArea>`, 'a legend'],
    [
      'a pie with names on it',
      `${TITLE}<c:plotArea><c:pieChart>${series(1)}<c:showCatName val="1"/></c:pieChart></c:plotArea>`,
      undefined,
    ],
  ])('tells what a chart misses: %s', (_, chart, missed) => {
    expect(answer('bare-charts', withChart(chart))).toEqual(
      missed === undefined ? [] : [`表 › 图表 1: a chart without ${missed}`],
    )
  })

  it('names an effect once, with the first slide that has it', () => {
    const moving = `<p:cSld>${shape('标题 1', '字')}</p:cSld><p:transition/>`
    const bytes = slides([
      shape('标题 1', '字'),
      moving,
      moving,
      `${moving}<p:timing><p:anim/></p:timing>`,
    ])
    expect(answer('shown-otherwise', bytes)).toEqual([
      '第 2 张: a transition, as in 2 more places',
      '第 4 张: animation',
    ])
  })
})
