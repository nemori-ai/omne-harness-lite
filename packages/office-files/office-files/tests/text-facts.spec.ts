import {
  document,
  packed,
  paragraph,
  relations,
  shape,
  slides,
  type Parts,
} from '@omne-harness/office-files/testing'
import { expect, it } from 'vitest'
import { faultsOf } from '../src/faults.ts'
import { openPackage } from '../src/package.ts'
import { pairedClosely } from '../src/pairs.ts'
import { slideFacts } from '../src/slide-units.ts'
import type { Strand } from '../src/units.ts'
import { wordFacts } from '../src/word-units.ts'
import { LIMITS } from './said.ts'

const open = (bytes: Uint8Array) => {
  const pack = openPackage(bytes, LIMITS)
  if (typeof pack === 'string') throw new Error(pack)
  return pack
}
const listed = (strands: readonly Strand[]) =>
  strands.map(({ name, isBeside, units }) => [
    name,
    isBeside,
    units.map(({ at, words, looks, hung }) => [
      at,
      words,
      looks.split('\n').filter(each => each !== ''),
      ...hung.map(({ what, said }) => `${what} ${said}`),
    ]),
  ])

it('tells of a text each paragraph: its words, how they look by their length, and what hangs there', () => {
  const body = [
    '<w:p w:rsidR="1"><w:pPr><w:pStyle w:val="H1"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>题</w:t></w:r></w:p>',
    '<w:p><w:r><w:rPr><w:i/><w:lang w:val="x"/></w:rPr><w:t xml:space="preserve">甲 </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>乙</w:t></w:r><w:r><w:tab/><w:t>丙</w:t></w:r><w:del w:id="1" w:author="陈"><w:r><w:delText>丁</w:delText></w:r></w:del><w:hyperlink r:id="l" w:history="1"><w:r><w:t>链</w:t></w:r></w:hyperlink><w:r><w:instrText> PAGE </w:instrText></w:r></w:p>',
    '<w:p><w:r><w:drawing><wp:docPr id="1" name="a"/><c:chart r:id="c"/></w:drawing></w:r><w:r><w:object><o:OLEObject r:id="o" ProgID="x"/></w:object></w:r><w:r><w:commentReference w:id="4"/></w:r><w:r><w:endnoteReference w:id="2"/></w:r></w:p>',
    `<w:tbl><w:tblPr><w:jc w:val="center"/></w:tblPr><w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:vAlign w:val="top"/></w:tcPr>${paragraph('格')}${paragraph('二')}</w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>`,
    `<w:p><w:r><w:pict><w:txbxContent>${paragraph('框里')}</w:txbxContent></w:pict></w:r></w:p>`,
    '<w:sectPr><w:headerReference r:id="h"/><w:pgSz w:w="9"/></w:sectPr>',
  ]
  const parts: Parts = {
    'word/c.xml': '<c:chartSpace><c:pieChart/></c:chartSpace>',
    'word/o.bin': '123456789',
    'word/comments.xml': `<w:comments><w:comment w:id="4" w:author="陈">${paragraph('太高')}</w:comment></w:comments>`,
    'word/endnotes.xml': `<w:endnotes><w:endnote w:id="2">${paragraph('出处')}</w:endnote></w:endnotes>`,
    'word/h.xml': `<w:hdr>${paragraph('内部')}</w:hdr>`,
    'word/settings.xml': '<w:settings><w:zoom w:percent="90"/><w:trackRevisions/></w:settings>',
    'word/styles.xml':
      '<w:styles><w:docDefaults><w:rPrDefault/></w:docDefaults><w:style w:styleId="H1"><w:name w:val="heading 1"/><w:next w:val="N"/><w:rPr><w:b/></w:rPr></w:style><w:style w:styleId="Z"><w:name w:val="没用"/></w:style><w:style w:styleId="D" w:default="1"><w:name w:val="Normal"/></w:style></w:styles>',
  }
  const { strands, things } = wordFacts(
    open(
      document(body.join(''), parts, [
        ['c', 'chart', 'c.xml'],
        ['o', 'oleObject', 'o.bin'],
        ['l', 'hyperlink', 'http://a.invalid/', 'External'],
        ['m', 'comments', 'comments.xml'],
        ['e', 'endnotes', 'endnotes.xml'],
        ['h', 'header', 'h.xml'],
        ['s', 'settings', 'settings.xml'],
      ]),
    ),
  )
  expect(listed(strands)).toEqual([
    [
      '',
      false,
      [
        ['题', '题', ['<pPr><pStyle val="H1"></></>', '1']],
        [
          '题 › 第 1 段',
          '甲 乙<tab></>丙<del>丁</><hyperlink history="1" id="http://a.invalid/"></>链{PAGE}',
          ['3<rPr><i></></>', expect.stringMatching(/^\d+$/u)],
        ],
        [
          '题 › 第 2 段',
          '',
          [],
          '图表 <drawing><docPr></><chart id="<chartSpace><pieChart></></>"></></>',
          '嵌入对象 <object><OLEObject ProgID="x" id="9:3421780262"></></>',
          '批注 陈:太高',
          '尾注 ',
        ],
        [
          '题 › 表 1!A1',
          '格',
          [
            '<tblPr><jc val="center"></></><trPr><tblHeader></></><tcPr><vAlign val="top"></></>',
            '1',
          ],
        ],
        ['题 › 表 1!A1', '二', ['1']],
        ['题 › 表 1!B1', '', []],
        ['题 › 第 3 段', '', [], '图片 <pict></>'],
        ['题 › 文本框 1', '框里', ['2']],
      ],
    ],
    ['尾注 1', true, [['尾注 1 › 第 1 段', '出处', ['2']]]],
    ['页眉 1', true, [['页眉 › 第 1 段', '内部', ['2']]]],
  ])
  expect(things.map(({ at, what, said }) => [at, what, said])).toEqual([
    ['版面 1', 'page setup', '<sectPr><pgSz w="9"></></>'],
    ['默认的样式', 'style', '<docDefaults><rPrDefault></></>'],
    ['样式 Normal', 'style', '<style default="1" styleId="D"><name val="Normal"></></>'],
    ['样式 heading 1', 'style', '<style styleId="H1"><name val="heading 1"></><rPr><b></></></>'],
    ['设置', 'trackRevisions', '<trackRevisions></>'],
  ])
})

it('tells of a slide each shape: where it stands, its words, and what hangs there', () => {
  const sp =
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="框" descr="说明"/></p:nvSpPr><p:spPr><a:off x="1"/></p:spPr><p:txBody><a:bodyPr/><a:p><a:pPr lvl="1"/><a:r><a:rPr lang="zh" dirty="0" b="1"/> <a:t>甲</a:t></a:r><a:r><a:rPr b="1"/><a:t>乙</a:t></a:r><a:br/><a:r><a:t>丙</a:t></a:r><a:endParaRPr/></a:p></p:txBody></p:sp>'
  const pic =
    '<p:pic><p:nvPicPr><p:cNvPr id="4" name="图"/></p:nvPicPr><p:blipFill><a:blip r:embed="i"/></p:blipFill></p:pic>'
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="组"/></p:nvGrpSpPr><p:grpSpPr><a:off x="7"/></p:grpSpPr>${shape('里', '内')}</p:grpSp>`
  const line =
    '<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="8" name="线"/></p:nvCxnSpPr><p:spPr><a:off x="2"/></p:spPr></p:cxnSp>'
  const table =
    '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="表"/></p:nvGraphicFramePr><a:tbl><a:tblGrid><a:gridCol w="5"/></a:tblGrid><a:tr h="3"><a:tc><a:txBody><a:p><a:r><a:t>一</a:t></a:r></a:p></a:txBody><a:tcPr anchor="ctr"/></a:tc></a:tr></a:tbl></p:graphicFrame>'
  const slide = `<p:sld show="0"><p:cSld><p:bg><a:solidFill/></p:bg><p:spTree>${sp}${pic}${group}${line}${table}</p:spTree></p:cSld><p:transition spd="slow"/></p:sld>`
  const { slides: all, things } = slideFacts(
    open(
      slides([slide], {
        'ppt/presentation.xml':
          '<p:presentation><p:sldIdLst><p:sldId r:id="s0"/></p:sldIdLst><p:sldSz cx="9" cy="5"/></p:presentation>',
        'ppt/slides/_rels/slide1.xml.rels': relations(
          ['i', 'image', '../i.png'],
          ['y', 'slideLayout', '../y.xml'],
          ['k', 'comments', '../k.xml'],
          ['n', 'notesSlide', '../n.xml'],
        ),
        'ppt/i.png': '123456789',
        'ppt/y.xml': '<p:sldLayout type="title"/>',
        'ppt/k.xml': '<p:cmLst><p:cm><p:text>换图</p:text></p:cm></p:cmLst>',
        'ppt/n.xml': `<p:notes>${shape('备注', '先讲')}<p:sp><p:nvSpPr><p:cNvPr id="1" name="页码"/></p:nvSpPr><p:ph type="sldNum"/><p:txBody><a:p><a:r><a:t>7</a:t></a:r></a:p></p:txBody></p:sp></p:notes>`,
      }),
    ),
  )
  expect(listed(all)).toEqual([
    [
      'ppt/slides/slide1.xml',
      false,
      [
        [
          '第 1 张',
          'hidden',
          ['<sldLayout type="title"></>', '<bg><solidFill></></>', '<transition spd="slow"></>'],
          '批注 <cmLst><cm><text>换图</></></>',
        ],
        [
          '第 1 张 › 框',
          '甲乙\v丙',
          [
            '<nvSpPr><cNvPr descr="说明"></></><spPr><off x="1"></></>',
            '<bodyPr></>',
            '<pPr lvl="1"></>',
            '2<rPr b="1"></>',
            '2',
          ],
        ],
        [
          '第 1 张 › 图',
          '',
          ['<nvPicPr><cNvPr></></><blipFill></>'],
          '图片 <blip embed="9:3421780262"></>',
        ],
        ['第 1 张 › 组合 1', '', ['<nvGrpSpPr><cNvPr></></><grpSpPr><off x="7"></></>']],
        ['第 1 张 › 里', '内', ['<nvSpPr><cNvPr></></>', '1']],
        ['第 1 张 › 连接线 1', '', ['<nvCxnSpPr><cNvPr></></><spPr><off x="2"></></>']],
        [
          '第 1 张 › 表',
          '',
          ['<nvGraphicFramePr><cNvPr></></><tbl><tblGrid><gridCol w="5"></></></>'],
        ],
        ['第 1 张 › 表!A1', '一', ['<tr h="3"></><tc><tcPr anchor="ctr"></></>', '1']],
        ['第 1 张 › 备注', '先讲', ['2']],
      ],
    ],
  ])
  expect(things).toEqual([{ at: '页面大小', what: 'page setup', said: '<sldSz cx="9" cy="5"></>' }])
})

it.each<[string, string, string, (number | undefined)[]]>([
  ['the same', 'a b c', 'a b c', [0, 1, 2]],
  ['one put in', 'a b c', 'a x b c', [0, 2, 3]],
  ['one taken out', 'a b c', 'a c', [0, undefined, 1]],
  ['one changed', 'a b c', 'a x c', [0, 1, 2]],
  ['one changed and one after it put in', 'a b c', 'a b+ x c', [0, 1, 3]],
  ['one put in before one that changed', 'a b c', 'a x b+ c', [0, 2, 3]],
  ['nothing left', 'a b', '', [undefined, undefined]],
  ['nothing before', '', 'a b', []],
  ['all others', 'a b', 'x y', [0, 1]],
])('finds again in another list: %s', (_, one, other, to) => {
  const list = (said: string) =>
    said
      .split(' ')
      .filter(each => each !== '')
      .map(each => ({ all: each, main: each.replace('+', '\n+') }))
  expect(pairedClosely(list(one), list(other))).toEqual(to)
})

it('says of each thing that keeps a file from being opened what and where', () => {
  const faults = (parts: Parts) => faultsOf(open(document(paragraph('字'), parts)))
  expect(faults({})).toEqual([])
  expect(
    faults({
      'word/_rels/h.xml.rels': relations(
        ['a', 'image', 'no.png'],
        ['b', 'hyperlink', 'no'],
        ['c', 'image', 'http://a.invalid/', 'External'],
      ),
    }),
  ).toEqual(['word/h.xml: word/no.png is missing'])
  expect(faults({ 'word/h.xml': '<a><b></a>' })).toEqual(['word/h.xml: </a>'])
  expect(faults({ 'word/h.vml': '<a><b></a>' })).toEqual([])
  const sheet = (inside: string) =>
    faults({ 'xl/worksheets/a.xml': `<worksheet>${inside}</worksheet>` })
  expect(sheet('<sheetData><row r="1"><c/></row><row r="3"/><row/></sheetData>')).toEqual([])
  expect(sheet('<sheetData><row r="1"/><c/></sheetData>')).toEqual([
    'xl/worksheets/a.xml: a cell outside a row',
  ])
  for (const wrong of [
    '<sheetData><row r="2"/><row r="1"/></sheetData>',
    '<sheetData><row r="2"/><row r="2"/></sheetData>',
    '<row r="1"/>',
  ])
    expect(sheet(wrong)).toEqual(['xl/worksheets/a.xml: rows out of order'])
})

it.each([
  ['word', '[Content_Types].xml', true],
  ['word', '_rels/.rels', true],
  ['word', 'word/_rels/document.xml.rels', true],
  ['powerpoint', '[Content_Types].xml', true],
  ['powerpoint', '_rels/.rels', true],
  ['powerpoint', 'ppt/_rels/presentation.xml.rels', false],
  ['excel', '[Content_Types].xml', false],
  ['excel', '_rels/.rels', false],
] as const)(
  'a %s file whose %s has a prefix on its elements stays shut: %s',
  (kind, name, isShut) => {
    const [main, type] = {
      word: ['word/document.xml', 'wordprocessingml.document'],
      powerpoint: ['ppt/presentation.xml', 'presentationml.presentation'],
      excel: ['xl/workbook.xml', 'spreadsheetml.sheet'],
    }[kind] as [string, string]
    const lists: Record<string, string> = {
      '[Content_Types].xml': `<Types><Override PartName="/${main}" ContentType="application/vnd.openxmlformats-officedocument.${type}.main+xml"/></Types>`,
      '_rels/.rels': relations(['r', 'officeDocument', main]),
      'word/_rels/document.xml.rels': relations(),
      'ppt/_rels/presentation.xml.rels': relations(),
    }
    const faults = (list: string) =>
      faultsOf(open(packed(kind, { [main]: '<x/>', [name]: list }))).map(each => each.split(',')[0])
    expect(faults(lists[name]!)).toEqual([])
    expect(faults(lists[name]!.replaceAll(/<(\/?)(?=[A-Z])/gu, '<$1ns0:'))).toEqual(
      isShut ? [`${name}: its elements have a prefix`] : [],
    )
  },
)
