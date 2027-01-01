import { describe, expect, it } from 'vitest'
import {
  document,
  packed,
  paragraph,
  relations,
  shape,
  sheetXml,
  slides,
  workbook,
} from '@omne-harness/office-files/testing'
import { readOffice, readingText } from '@omne-harness/office-files'
import { LIMITS, read, said } from './said.ts'

const run = (inside: string) => `<w:p>${inside}</w:p>`
const text = (value: string, properties = '') =>
  `<w:r>${properties === '' ? '' : `<w:rPr>${properties}</w:rPr>`}<w:t>${value}</w:t></w:r>`

describe('Word', () => {
  it('puts a cell at its first column, however many it spans or are left out before it', () => {
    const cell = (value: string, span = 1) =>
      `<w:tc><w:tcPr><w:gridSpan w:val="${String(span)}"/></w:tcPr>${paragraph(value)}</w:tc>`
    const rows = `<w:tr>${cell('合计', 3)}${cell('9')}</w:tr><w:tr><w:trPr><w:gridBefore w:val="2"/></w:trPr>${cell('后')}</w:tr>`
    expect(said(document(`<w:tbl>${rows}</w:tbl>`))).toEqual([
      '表 1!A1:D1 | 合计 |  |  | 9',
      '表 1!C2 | 后',
    ])
  })

  it('reads what is no plain letter: hyphens, boxes that are ticked, raised numbers and formulas', () => {
    const symbol = (char: string) => `<w:r><w:sym w:font="Wingdings" w:char="${char}"/></w:r>`
    const file = document(
      run(`${text('增长')}<w:r><w:noBreakHyphen/></w:r>${text('5%')}`) +
        run(`${symbol('F0FE')}${text('同意 ')}${symbol('F0A8')}${text('不同意')}`) +
        run(`${text('10')}${text('6', '<w:vertAlign w:val="superscript"/>')}${text(' 元')}`) +
        run(
          '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>12</m:t></m:r></m:den></m:f></m:oMath>',
        ) +
        '<w:altChunk r:id="a"/>' +
        run(symbol('F04A')),
    )
    expect(said(file)).toEqual([
      '第 1 段 | 增长-5%',
      '第 2 段 | ☑同意 ☐不同意',
      '第 3 段 | 10^6 元',
      '第 4 段 | (1)/(12)',
      '第 5 段 | [symbol]',
    ])
    expect(read(file).unread).toEqual([
      { what: 'inserted documents', count: 1 },
      { what: 'symbols', count: 1 },
    ])
  })

  it('writes the numbers Word gives clauses, by the levels and starts of their list', () => {
    const level = (at: number, format: string, says: string, start = 1) =>
      `<w:lvl w:ilvl="${String(at)}"><w:start w:val="${String(start)}"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${says}"/></w:lvl>`
    const numbering = `<w:numbering><w:abstractNum w:abstractNumId="7">${level(0, 'chineseCountingThousand', '第%1条')}${level(1, 'decimal', '%1.%2')}</w:abstractNum><w:abstractNum w:abstractNumId="8">${level(0, 'bullet', '')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="7"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="10"/></w:lvlOverride></w:num></w:numbering>`
    const item = (value: string, list: number, at = 0) =>
      `<w:p><w:pPr><w:numPr><w:ilvl w:val="${String(at)}"/><w:numId w:val="${String(list)}"/></w:numPr></w:pPr>${text(value)}</w:p>`
    const body = [
      item('标的', 1),
      item('甲', 1, 1),
      item('乙', 1, 1),
      item('价款', 1),
      item('丙', 1, 1),
      item('点', 2),
      item('另起', 3),
      item('没有编号', 0),
    ]
    const file = document(body.join(''), { 'word/numbering.xml': numbering }, [
      ['n', 'numbering', 'numbering.xml'],
    ])
    expect(said(file).map(line => line.split(' | ')[1])).toEqual([
      '第一条 标的',
      '一.1 甲',
      '一.2 乙',
      '第二条 价款',
      '二.1 丙',
      '点',
      '第十条 另起',
      '没有编号',
    ])
  })

  it('takes the list and the level a style names, and writes the formats its levels ask for', () => {
    const formats = [
      ['upperLetter', 'C'],
      ['lowerRoman', 'iii'],
      ['decimalEnclosedCircle', '③'],
      ['decimalZero', '03'],
      ['chineseLegalSimplified', '叁'],
      ['none', ''],
    ] as const
    const level = ([format]: readonly [string, string], at: number) =>
      `<w:lvl w:ilvl="${String(at)}"><w:start w:val="3"/><w:numFmt w:val="${format}"/><w:lvlText w:val="%${String(at + 1)})"/></w:lvl>`
    const legal =
      '<w:lvl w:ilvl="6"><w:start w:val="2"/><w:numFmt w:val="decimal"/><w:isLgl/><w:lvlText w:val="%1.%7"/></w:lvl>'
    const style = (at: number) =>
      `<w:style w:styleId="S${String(at)}"><w:basedOn w:val="List"/><w:pPr><w:numPr><w:ilvl w:val="${String(at)}"/></w:numPr></w:pPr></w:style>`
    const parts = {
      'word/styles.xml': `<w:styles><w:style w:styleId="List"><w:basedOn w:val="S0"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>${[0, 1, 2, 3, 4, 5, 6].map(style).join('')}</w:styles>`,
      'word/numbering.xml': `<w:numbering><w:abstractNum w:abstractNumId="0">${formats.map(level).join('')}${legal}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    }
    const body = [0, 1, 2, 3, 4, 5, 6].map(at => paragraph('项', `S${String(at)}`)).join('')
    const file = document(body, parts, [['n', 'numbering', 'numbering.xml']])
    expect(said(file).map(line => line.split(' | ')[1])).toEqual([
      ...formats.map(([, number]) => (number === '' ? '项' : `${number}) 项`)),
      '3.2 项',
    ])
  })

  it('tells a chart that stands in the text', () => {
    const chart = (id: string) => `<w:r><w:drawing><c:chart r:id="${id}"/></w:drawing></w:r>`
    const parts = { 'word/charts/chart1.xml': '<c:chartSpace><c:pieChart/></c:chartSpace>' }
    const more = [['c', 'chart', 'charts/chart1.xml']] as const
    expect(said(document(run(text('见图') + chart('c') + chart('none')), parts, more))).toEqual([
      '图表 1 | chart (pie) no title',
      '第 1 段 | 见图',
    ])
  })

  it('knows a heading by the style its style is made from, and not by what it was before a change', () => {
    const styles =
      '<w:styles><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Mine"><w:name w:val="条款"/><w:basedOn w:val="H1"/></w:style><w:style w:styleId="Plain"><w:name w:val="平"/><w:basedOn w:val="H1"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style></w:styles>'
    const was =
      '<w:p><w:pPr><w:pPrChange><w:pPr><w:pStyle w:val="H1"/></w:pPr></w:pPrChange></w:pPr><w:r><w:t>原是标题</w:t></w:r></w:p>'
    const body = paragraph('付款', 'Mine') + paragraph('正文', 'Plain') + was
    expect(said(document(body, { 'word/styles.xml': styles }))).toEqual([
      '付款 | heading: 付款',
      '付款 › 第 1 段 | 正文',
      '付款 › 第 2 段 | 原是标题',
    ])
  })

  it('names a note where it is called and where it stands by the same number', () => {
    const call = (kind: string, id: string) => `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`
    const parts = {
      'word/footnotes.xml': `<w:footnotes><w:footnote w:type="separator" w:id="-1"><w:p/></w:footnote><w:footnote w:id="1">${paragraph('另一条')}</w:footnote><w:footnote w:id="2">${paragraph('含税')}</w:footnote></w:footnotes>`,
      'word/endnotes.xml': `<w:endnotes><w:endnote w:id="1">${paragraph('出处')}</w:endnote></w:endnotes>`,
    }
    const body = run(
      `${text('价款')}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>${text('见')}${call('footnote', '1')}${call('endnote', '1')}`,
    )
    const more = [
      ['f', 'footnotes', 'footnotes.xml'],
      ['e', 'endnotes', 'endnotes.xml'],
    ] as const
    expect(said(document(body, parts, more))).toEqual([
      '第 1 段 | 价款[脚注 1]见[脚注 2][尾注 1]',
      '脚注 2 › 第 1 段 | 另一条',
      '脚注 1 › 第 1 段 | 含税',
      '尾注 1 › 第 1 段 | 出处',
    ])
  })

  it('numbers text boxes, so that two of them are two places', () => {
    const box = (value: string) =>
      `<w:r><w:pict><w:txbxContent>${paragraph(value)}</w:txbxContent></w:pict></w:r>`
    expect(said(document(run(box('甲') + box('乙'))))).toEqual(['文本框 1 | 甲', '文本框 2 | 乙'])
  })
})

describe('Excel', () => {
  const drawn = (drawing: string, rels: string, more = {}) =>
    workbook([['表', sheetXml([[1]])]], {
      'xl/worksheets/_rels/sheet1.xml.rels': relations([
        'd',
        'drawing',
        '../drawings/drawing1.xml',
      ]),
      'xl/drawings/drawing1.xml': `<xdr:wsDr>${drawing}</xdr:wsDr>`,
      'xl/drawings/_rels/drawing1.xml.rels': rels,
      ...more,
    })

  it('reads the boxes laid over a sheet, and numbers them and the charts', () => {
    const box =
      '<xdr:sp><xdr:txBody><a:p><a:r><a:t>口径含税</a:t></a:r></a:p></xdr:txBody></xdr:sp>'
    const chart = (id: string) => `<xdr:graphicFrame><c:chart r:id="${id}"/></xdr:graphicFrame>`
    const bar =
      '<c:chartSpace><c:chart><c:title><c:tx><c:strRef><c:f>表!A1</c:f><c:strCache><c:pt><c:v>利润</c:v></c:pt></c:strCache></c:strRef></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:val><c:numRef><c:f>表!B2:B5</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>'
    const dots =
      '<c:chartSpace><c:chart><c:plotArea><c:scatterChart><c:ser><c:xVal><c:numRef><c:f>表!A2:A5</c:f></c:numRef></c:xVal><c:yVal><c:numRef><c:f>表!B2:B5</c:f></c:numRef></c:yVal></c:ser></c:scatterChart></c:plotArea></c:chart></c:chartSpace>'
    const file = drawn(
      `${box}${chart('one')}${chart('two')}<xdr:pic/>`,
      relations(['one', 'chart', '../charts/1.xml'], ['two', 'chart', '../charts/2.xml']),
      { 'xl/charts/1.xml': bar, 'xl/charts/2.xml': dots },
    )
    expect(said(file).slice(2)).toEqual([
      '表 › 文本框 1 | 口径含税',
      '表 › 图表 1 | chart (bar) "利润" of 表!B2:B5',
      '表 › 图表 2 | chart (scatter) no title of 表!A2:A5, 表!B2:B5',
    ])
    expect(read(file).unread).toEqual([{ what: 'pictures', count: 1 }])
  })

  it('reads the header and footer of a sheet, and counts what is embedded', () => {
    const after =
      '<headerFooter><oddHeader>&amp;L&amp;"宋体,加粗"&amp;12内部资料&amp;R&amp;P</oddHeader><oddFooter>&amp;C研发 &amp;&amp; 市场</oddFooter></headerFooter>'
    const file = workbook([['表', sheetXml([[1]], after)]], {
      'xl/worksheets/_rels/sheet1.xml.rels': relations(
        ['o', 'oleObject', '../embeddings/1.bin'],
        ['p', 'package', '../embeddings/2.docx'],
      ),
    })
    expect(said(file).slice(2)).toEqual(['表 › 页眉 | 内部资料', '表 › 页脚 | 研发 & 市场'])
    expect(read(file).unread).toEqual([{ what: 'embedded objects', count: 2 }])
  })

  it('tells a result that is an empty text from one that was never stored, and guesses neither', () => {
    const cells =
      '<c r="A1" t="str"><f>IF(B1="","",B1)</f><v></v></c><c r="B1" t="b"><f>C1&gt;1</f></c><c r="C1" t="b"><v>1</v></c>'
    const sheet = `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`
    expect(said(workbook([['表', sheet]])).slice(1)).toEqual([
      '表!A1:C1 |  |  | TRUE',
      '表!A1 | =IF(B1="","",B1) → ""',
      '表!B1 | =C1>1 → no value is stored',
    ])
  })

  it('takes a value that is there and empty, as openpyxl leaves it, for one that was never stored', () => {
    const cells =
      '<row r="1"><c r="A1"><f>1+1</f><v/></c><c r="B1"><f>A1</f><v></v></c><c r="C1" t="str"><f>""</f><v></v></c></row>'
    const sheet = `<worksheet><sheetData>${cells}</sheetData></worksheet>`
    expect(said(workbook([['表', sheet]])).filter(line => line.includes('='))).toEqual([
      '表!A1 | =1+1 → no value is stored',
      '表!B1 | =A1 → no value is stored',
      '表!C1 | ="" → ""',
    ])
  })

  it('names every hidden row and merged range, in one line while they are few', () => {
    const hidden = Array.from({ length: 40 }, (_, at) => at + 1).filter(row => row !== 20)
    const rows = hidden.map(row => `<row r="${String(row)}" hidden="1"/>`).join('')
    const ranges = Array.from({ length: 60 }, (_, at) => `A${String(at + 1)}:B${String(at + 1)}`)
    const merged = ranges.map(ref => `<mergeCell ref="${ref}"/>`).join('')
    const sheet = `<worksheet><sheetData>${rows}</sheetData><mergeCells>${merged}</mergeCells></worksheet>`
    expect(said(workbook([['表', sheet]]))).toEqual([
      '表 | sheet merged 60 ranges, listed below; hidden rows 1:19, 21:40',
      `表 | merged ${ranges.join(', ')}`,
    ])
  })

  it('keeps a formula of many lines in one line, wherever it stands', () => {
    const names =
      '<definedNames><definedName name="率">LET(a,1,\n  a*2)</definedName></definedNames>'
    const file = packed('excel', {
      'xl/workbook.xml': `<workbook><sheets><sheet name="表" ns1:id="s0"/></sheets>${names}</workbook>`,
      'xl/_rels/workbook.xml.rels': relations(['s0', 'worksheet', 'worksheets/sheet1.xml']),
      'xl/worksheets/sheet1.xml': sheetXml([['一']]),
    })
    expect(said(file)).toEqual(['表 | sheet', '表!A1 | 一', '率 | name for LET(a,1, a*2)'])
  })

  it('does not count a cell whose place is no place, and stops at too much said in a comment', () => {
    const odd = `<worksheet><sheetData><row r="1"><c r="${'Z'.repeat(300)}1"><v>7</v></c></row></sheetData></worksheet>`
    expect(said(workbook([['表', odd]]))[1]).toBe('表!A1 | 7')
    const file = workbook([['表', sheetXml([[1]])]], {
      'xl/worksheets/_rels/sheet1.xml.rels': relations(['c', 'comments', '../comments1.xml']),
      'xl/comments1.xml': `<comments><comment ref="A1"><text><t>${'字'.repeat(5_000)}</t></text></comment></comments>`,
    })
    expect(readOffice(file, { ...LIMITS, saidCharacters: 4_000 })).toBe('too-large')
  })
})

describe('PowerPoint', () => {
  it('counts a slide once, whatever sections the slides are put in', () => {
    const list = (prefix: string, made: string) =>
      `<${prefix}:sldIdLst>${made}</${prefix}:sldIdLst>`
    const file = packed('powerpoint', {
      'ppt/presentation.xml': `<p:presentation>${list('p', '<p:sldId id="256" rel:id="s0"/>')}<p:extLst><p:ext><p14:sectionLst><p14:section>${list('p14', '<p14:sldId id="256"/>')}</p14:section></p14:sectionLst></p:ext></p:extLst></p:presentation>`,
      'ppt/_rels/presentation.xml.rels': relations(['s0', 'slide', 'slides/slide1.xml']),
      'ppt/slides/slide1.xml': `<p:sld>${shape('标题 1', '一')}</p:sld>`,
    })
    expect(said(file)).toEqual(['第 1 张 | slide', '第 1 张 › 标题 1 | 一'])
  })

  it('keeps a number that stands in the notes, and leaves out the number of the page', () => {
    const page =
      '<p:sp><p:nvSpPr><p:cNvPr id="9" name="页码"/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:fld><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp>'
    const parts = {
      'ppt/slides/_rels/slide1.xml.rels': relations(['n', 'notesSlide', '../notesSlides/1.xml']),
      'ppt/notesSlides/1.xml': `<p:notes>${shape('备注', '目标值', '3000')}${page}<p:sp><p:nvSpPr><p:cNvPr id="8" name="旧页码"/></p:nvSpPr><p:txBody><a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld></a:p></p:txBody></p:sp></p:notes>`,
    }
    expect(said(slides([page], parts))).toEqual([
      '第 1 张 | slide',
      '第 1 张 › 备注 | 目标值',
      '第 1 张 › 备注 | 3000',
    ])
  })
})

describe('all three', () => {
  it('say at the top that a file is signed', () => {
    const signed = document(paragraph('正文'), {
      '_rels/.rels': `${relations(['rId1', 'officeDocument', 'word/document.xml']).replace('</Relationships>', '')}<Relationship Id="s" Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin" Target="_xmlsignatures/origin.sigs"/></Relationships>`,
    })
    expect(readingText(read(signed))).toMatch(/^Word document, digitally signed\./u)
    expect(readingText(read(document(paragraph('正文'))))).toMatch(/^Word document\./u)
  })

  it('know a file that says nothing: a sheet or a slide alone is no text', () => {
    expect(read(workbook([['表', sheetXml([])]])).isSilent).toBe(true)
    expect(read(slides(['<p:pic/>'])).isSilent).toBe(true)
    expect(read(document('')).isSilent).toBe(true)
    expect(read(slides([shape('标题 1', '一')])).isSilent).toBe(false)
  })

  it('take an attribute as long as it is', () => {
    const at = Array.from({ length: 900 }, (_, row) => `A${String(row + 1)}`).join(' ')
    const after = `<dataValidations><dataValidation type="list" sqref="${at}"><formula1>"是,\n否"</formula1></dataValidation></dataValidations>`
    expect(said(workbook([['表', sheetXml([[1]], after)]])).at(-1)).toBe(
      `表!${at} | choose one of "是, 否"`,
    )
  })
})
