import { compareOffice, type Difference } from '@omne-harness/office-files'
import {
  document,
  packed,
  paragraph,
  relations,
  shape,
  sheetXml,
  slides,
  type MadeCell,
  type Relation,
} from '@omne-harness/office-files/testing'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { EVERYTHING } from '../src/meant.ts'
import { LIMITS } from './said.ts'

/** Each switch changes one thing of a file, whatever the others do. */
type Made = (on: ReadonlySet<string>) => Uint8Array

const EXCEL = [
  'value',
  'formula',
  'looks',
  'merged',
  'hidden row',
  'hidden sheet',
  'panes',
  'filter',
  'choice',
  'link',
  'comment',
  'drawn',
  'name',
  'row put in',
  'sheet put in',
  'sheet taken out',
  'macros',
] as const
const madeExcel: Made = on => {
  const if_ = (name: (typeof EXCEL)[number], yes: string, no = '') => (on.has(name) ? yes : no)
  const moved = on.has('row put in') ? 1 : 0
  const at = (row: number) => String(row + moved)
  const rows: MadeCell[][] = [
    ['名称', '单价', '数量', '合计'],
    ...(moved === 1 ? [['新的', 1, 1, { f: 'B2*C2', v: 1 }]] : []),
    [
      '甲',
      on.has('value') ? 11 : 10,
      2,
      { f: `B${at(2)}*C${at(2)}`, v: on.has('value') ? 22 : 20 },
    ],
    [
      '乙',
      20,
      3,
      { f: `B${at(3)}*C${at(3)}${if_('formula', '*2')}`, v: on.has('formula') ? 120 : 60 },
    ],
    ['丙', 30, 4, { f: `B${at(4)}*C${at(4)}`, v: 120 }],
  ]
  const after = [
    `<mergeCells><mergeCell ref="F1:G1"/>${if_('merged', `<mergeCell ref="F${at(3)}:G${at(3)}"/>`)}</mergeCells>`,
    if_('filter', `<autoFilter ref="A1:D${at(4)}"/>`),
    if_(
      'choice',
      `<dataValidations><dataValidation type="list" sqref="A${at(3)}"><formula1>"甲,乙"</formula1></dataValidation></dataValidations>`,
    ),
    if_('link', `<hyperlinks><hyperlink ref="A${at(4)}" location="附!A1"/></hyperlinks>`),
    '<drawing r:id="d"/>',
  ].join('')
  const views = if_(
    'panes',
    '<sheetViews><sheetView><pane ySplit="1" state="frozen"/></sheetView></sheetViews>',
  )
  const main = sheetXml(rows, after)
    .replace('<worksheet>', `<worksheet>${views}`)
    .replace(`<row r="${at(3)}"`, `<row r="${at(3)}"${if_('hidden row', ' hidden="1"')}`)
    .replace(`<c r="A${at(4)}"`, `<c r="A${at(4)}"${if_('looks', ' s="1"')}`)
  const sheets = [
    ['预算', main, ''],
    ['附', sheetXml([['不动']]), if_('hidden sheet', ' state="hidden"')],
    ...(on.has('sheet taken out') ? [] : [['旧表', sheetXml([['旧']]), '']]),
    ...(on.has('sheet put in') ? [['新表', sheetXml([['新']]), '']] : []),
  ] as const
  return packed(
    'excel',
    {
      'xl/workbook.xml': `<workbook><sheets>${sheets.map(([name, , state], index) => `<sheet name="${name}"${state} r:id="s${String(index)}"/>`).join('')}</sheets><definedNames><definedName name="税率">${if_('name', '0.13', '0.06')}</definedName></definedNames></workbook>`,
      'xl/_rels/workbook.xml.rels': relations(
        ...sheets.map(([name], index): Relation => [
          `s${String(index)}`,
          'worksheet',
          `worksheets/${name}.xml`,
        ]),
        ['st', 'styles', 'styles.xml'],
        ['v', 'vbaProject', 'vbaProject.bin'],
      ),
      ...Object.fromEntries(sheets.map(([name, xml]) => [`xl/worksheets/${name}.xml`, xml])),
      'xl/styles.xml':
        '<styleSheet><fonts><font><sz val="11"/></font><font><sz val="11"/><b/></font></fonts><cellXfs><xf fontId="0"/><xf fontId="1"/></cellXfs></styleSheet>',
      'xl/vbaProject.bin': if_('macros', '别的宏', '宏'),
      'xl/worksheets/_rels/预算.xml.rels': relations(
        ['d', 'drawing', '../drawings/d.xml'],
        ['c', 'comments', '../comments.xml'],
      ),
      'xl/comments.xml': `<comments><commentList><comment ref="A1"><text><t>${if_('comment', '改过', '原来')}</t></text></comment></commentList></comments>`,
      'xl/drawings/d.xml':
        '<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:row>0</xdr:row></xdr:from><xdr:pic><a:blip r:embed="i"/></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>',
      'xl/drawings/_rels/d.xml.rels': relations(['i', 'image', '../media/i.png']),
      'xl/media/i.png': if_('drawn', '别的图', '图'),
    },
    'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
  )
}

const WORD = [
  'words',
  'paragraph gone',
  'paragraph put in',
  'looks',
  'cell',
  'row put in',
  'picture gone',
  'comment',
  'header',
  'style',
  'page',
  'macros',
] as const
const madeWord: Made = on => {
  const if_ = (name: (typeof WORD)[number], yes: string, no = '') => (on.has(name) ? yes : no)
  const cell = (said: string) => `<w:tc>${paragraph(said)}</w:tc>`
  const row = (...cells: string[]) => `<w:tr>${cells.map(cell).join('')}</w:tr>`
  const body = [
    paragraph('付款', 'H1'),
    paragraph(if_('words', '首付五成。', '首付三成。')),
    if_('paragraph gone', '', paragraph('发票先开，款项后付。')),
    if_('paragraph put in', paragraph('全新的一段，跟别的都不像。')),
    `<w:p><w:r>${if_('looks', '<w:rPr><w:b/></w:rPr>')}<w:t>余款验收后付清。</w:t></w:r></w:p>`,
    `<w:tbl>${row('期', '比例')}${row('一', if_('cell', '50%', '30%'))}${if_('row put in', row('二', '70%'))}</w:tbl>`,
    paragraph('违约', 'H1'),
    `<w:p><w:r><w:t>按日万分之五。</w:t></w:r>${if_('picture gone', '', '<w:r><w:drawing><a:blip r:embed="i"/></w:drawing></w:r>')}<w:r><w:commentReference w:id="1"/></w:r></w:p>`,
    `<w:sectPr><w:pgSz w:w="${if_('page', '16838', '11906')}"/></w:sectPr>`,
  ]
  return document(
    body.join(''),
    {
      'word/styles.xml': `<w:styles><w:style w:styleId="H1"><w:name w:val="heading 1"/><w:rPr><w:sz w:val="${if_('style', '36', '28')}"/></w:rPr></w:style></w:styles>`,
      'word/i.png': '图',
      'word/h.xml': `<w:hdr>${paragraph(if_('header', '公开', '内部'))}</w:hdr>`,
      'word/comments.xml': `<w:comments><w:comment w:id="1" w:author="陈">${paragraph(if_('comment', '行', '太高'))}</w:comment></w:comments>`,
      'word/vbaProject.bin': if_('macros', '别的宏', '宏'),
    },
    [
      ['i', 'image', 'i.png'],
      ['h', 'header', 'h.xml'],
      ['c', 'comments', 'comments.xml'],
      ['v', 'vbaProject', 'vbaProject.bin'],
    ],
  )
}

const SLIDES = [
  'words',
  'shape gone',
  'shape put in',
  'cell',
  'picture',
  'slide gone',
  'slide put in',
  'moving',
  'macros',
] as const
const madeSlides: Made = on => {
  const if_ = (name: (typeof SLIDES)[number], yes: string, no = '') => (on.has(name) ? yes : no)
  const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="表格 1"/></p:nvGraphicFramePr><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>${if_('cell', '450万', '430万')}</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>`
  const picture =
    '<p:pic><p:nvPicPr><p:cNvPr id="9" name="图片 1"/></p:nvPicPr><a:blip r:embed="i"/></p:pic>'
  const made = [
    shape('标题 1', if_('words', '少等 9 分钟', '少等 5 分钟')) +
      if_('shape gone', '', shape('正文 2', '排队从一刻钟降到十分钟')) +
      if_('shape put in', shape('注 3', '数字来自门店')) +
      picture,
    `<p:cSld>${shape('标题 1', '要多少钱')}${table}</p:cSld>${if_('moving', '<p:transition><p:fade/></p:transition>')}`,
    ...(on.has('slide put in') ? [shape('标题 1', '风险一页，全是新写的字')] : []),
    ...(on.has('slide gone') ? [] : [shape('标题 1', '下一步怎么走')]),
  ]
  const own = made.map((_, index): Relation => [
    `s${String(index)}`,
    'slide',
    `slides/slide${String(index + 1)}.xml`,
  ])
  return slides(made, {
    'ppt/_rels/presentation.xml.rels': relations(...own, ['v', 'vbaProject', 'vbaProject.bin']),
    'ppt/slides/_rels/slide1.xml.rels': relations(['i', 'image', '../media/i.png']),
    'ppt/media/i.png': if_('picture', '别的图', '图'),
    'ppt/vbaProject.bin': if_('macros', '别的宏', '宏'),
  })
}

const keyOf = ({ at, what, how }: Difference) => `${at} | ${what} | ${how}`
const mayBeMeant = ({ what, how }: Difference) => what !== 'macros' && how !== 'left-behind'

it.each([
  ['a workbook', EXCEL, madeExcel],
  ['a text', WORD, madeWord],
  ['slides', SLIDES, madeSlides],
] as const)(
  'every change of %s is found, each difference in one class, and naming all that was beyond lets it through but for macros',
  (_, switches, made) => {
    const base = made(new Set())
    const compared = (now: Uint8Array, meant: readonly string[]) => {
      const answer = compareOffice({ base, now, isNew: false, meant, at: 0 }, LIMITS)
      if (!('beyond' in answer)) throw new Error(JSON.stringify(answer))
      return answer
    }
    const judge = (on: readonly string[], named: number) => {
      const now = made(new Set(on))
      const first = compared(now, [])
      expect(first.changed).toEqual([])
      const all = first.beyond.map(keyOf).sort()
      expect(new Set(all).size).toBe(all.length)
      const some = compared(
        now,
        first.beyond.slice(0, named).map(({ at }) => at),
      )
      expect([...some.changed, ...some.beyond].map(keyOf).sort()).toEqual(all)
      const again = compared(
        now,
        first.beyond.map(({ at }) => at),
      )
      expect(again.unknown).toEqual([])
      expect(again.beyond.filter(mayBeMeant)).toEqual([])
      const isKept = compared(now, [...first.beyond.map(({ at }) => at), EVERYTHING]).kind
      if (on.includes('macros')) expect(isKept).toBe('beyond')
    }
    expect(
      compareOffice({ base, now: made(new Set()), isNew: false, meant: [], at: 0 }, LIMITS),
    ).toEqual({ kind: 'same', isToTheByte: true })
    for (const one of switches) judge([one], 0)
    fc.assert(fc.property(fc.subarray([...switches], { minLength: 1 }), fc.nat(6), judge), {
      numRuns: 300,
    })
  },
)
