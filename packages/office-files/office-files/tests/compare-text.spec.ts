import { compareOffice, editOffice, type Compared } from '@omne-harness/office-files'
import {
  document,
  paragraph,
  relations,
  shape,
  slides,
  type Parts,
  type Relation,
} from '@omne-harness/office-files/testing'
import { describe, expect, it } from 'vitest'
import { EVERYTHING } from '../src/meant.ts'
import { LIMITS } from './said.ts'

const compared = (base: Uint8Array, now: Uint8Array, ...meant: string[]) =>
  compareOffice({ base, now, isNew: false, meant, at: 0 }, LIMITS)
const beyond = (answer: Compared) =>
  'beyond' in answer ? answer.beyond.map(({ at, how }) => `${at} ${how}`).sort() : answer.kind

const run = (text: string, looks = '') =>
  `<w:r>${looks === '' ? '' : `<w:rPr>${looks}</w:rPr>`}<w:t>${text}</w:t></w:r>`
const P = (...inside: string[]) => `<w:p>${inside.join('')}</w:p>`
const cell = (text: string, looks = '') =>
  `<w:tc><w:tcPr>${looks}</w:tcPr>${paragraph(text)}</w:tc>`
const BODY = [
  paragraph('付款', 'H1'),
  paragraph('首付三成。'),
  P(run('余款'), run('验收后', '<w:b/>'), run('付清。')),
  `<w:tbl><w:tblPr/><w:tr>${cell('期')}${cell('比例')}</w:tr><w:tr>${cell('一')}${cell('30%')}</w:tr></w:tbl>`,
  paragraph('违约', 'H1'),
  paragraph('按日万分之五。'),
]
const text = (body: readonly string[], parts: Parts = {}, more: readonly Relation[] = []) =>
  document(body.join(''), parts, more)
const put = (at: number, ...made: string[]) => BODY.toSpliced(at, 1, ...made)

describe('a text', () => {
  it.each<[string, readonly string[], string[], string[]]>([
    [
      'another wording',
      put(1, paragraph('首付五成。')),
      ['付款 › 第 1 段 content'],
      ['付款 › 第 1 段'],
    ],
    ['a paragraph less', put(1), ['付款 › 第 1 段 gone'], ['付款 › 第 1 段']],
    [
      'a paragraph more',
      put(1, BODY[1]!, paragraph('另有质保金。')),
      ['付款 › 第 2 段 new'],
      ['付款 › 第 2 段'],
    ],
    [
      'another look',
      put(1, P(run('首付三成。', '<w:color w:val="FF0000"/>'))),
      ['付款 › 第 1 段 looks'],
      ['付款 › 第 1 段'],
    ],
    [
      'bold elsewhere',
      put(2, P(run('余款验'), run('收后', '<w:b/>'), run('付清。'))),
      ['付款 › 第 2 段 looks'],
      ['付款 › 第 2 段'],
    ],
    [
      'a cell',
      put(3, BODY[3]!.replace('30%', '50%')),
      ['付款 › 表 1!B2 content'],
      ['付款 › 表 1!A2:B2', '付款 › 表 1'],
    ],
    [
      'the look of a cell',
      put(3, BODY[3]!.replace(cell('30%'), cell('30%', '<w:shd w:fill="FF0000"/>'))),
      ['付款 › 表 1!B2 looks'],
      ['付款 › 表 1!B2'],
    ],
    ['a heading', put(4, paragraph('违约责任', 'H1')), ['违约责任 content'], ['违约', '违约责任']],
  ])('with %s is told of there, and goes through where it was meant', (_, now, found, places) => {
    const [base, after] = [text(BODY), text(now)]
    expect(beyond(compared(base, after))).toEqual(found)
    for (const place of [...places, '付款 › 第 9 段', EVERYTHING].filter(
      place => !place.includes('第 9'),
    ))
      expect(compared(base, after, place).kind, place).toBe('within')
    expect(beyond(compared(base, after, '没有这一节'))).toEqual(found)
    const whole = found[0]!.startsWith('付款') ? '付款' : '违约'
    expect(compared(base, after, whole).kind).toBe('within')
  })

  it('is the same by other runs, marks Word keeps for itself, and ids', () => {
    const now = put(
      2,
      `<w:p w:rsidR="00A1" w14:paraId="7"><w:proofErr w:type="spellStart"/><w:bookmarkStart w:id="3" w:name="_GoBack"/>${run('余')}${run('款')}${run('验收后', '<w:b/><w:lang w:val="zh-CN"/>')}<w:r w:rsidR="1"><w:lastRenderedPageBreak/><w:t>付清。</w:t></w:r></w:p>`,
    )
    expect(compared(text(BODY), text(now))).toEqual({ kind: 'same', isToTheByte: false })
  })

  it('tells a blank line by what stands beside it', () => {
    const now = text([...BODY.slice(0, 1), paragraph('首付五成。'), P(), ...BODY.slice(2)])
    expect(beyond(compared(text(BODY), now))).toEqual([
      '付款 › 第 1 段 content',
      '付款 › 第 2 段 new',
    ])
    expect(beyond(compared(text(BODY), now, '付款 › 第 1 段'))).toEqual([])
    const far = text([...BODY.slice(0, 5), P(), BODY[5]!])
    expect(beyond(compared(text(BODY), far, '付款 › 第 1 段'))).toEqual(['违约 › 第 1 段 new'])
  })

  const more = [
    ['i', 'image', 'i.png'],
    ['c', 'comments', 'comments.xml'],
    ['h', 'header', 'h.xml'],
    ['n', 'footnotes', 'n.xml'],
  ] as const
  const hung = (image = '图的字节', comment = '太高', header = '内部', note = '含税'): Parts => ({
    'word/i.png': image,
    'word/comments.xml': `<w:comments><w:comment w:id="1" w:author="陈">${paragraph(comment)}</w:comment></w:comments>`,
    'word/h.xml': `<w:hdr>${paragraph(header)}</w:hdr>`,
    'word/n.xml': `<w:footnotes><w:footnote w:id="2">${paragraph(note)}</w:footnote></w:footnotes>`,
  })
  const picture =
    '<w:r><w:drawing><wp:docPr id="5" name="图 5"/><a:blip r:embed="i"/></w:drawing></w:r>'
  const withAll = put(
    1,
    P(
      run('首付三成。'),
      picture,
      '<w:r><w:commentReference w:id="1"/></w:r><w:r><w:footnoteReference w:id="2"/></w:r>',
    ),
  )

  it('has lost a picture, a comment or a note when they are not named, whatever else was meant', () => {
    const base = text(withAll, hung(), more)
    const now = text(BODY, hung(), more)
    const lost = ['图片', '批注', '脚注'].map(what => `付款 › 第 1 段 › ${what}`)
    for (const meant of [[], ['付款'], [EVERYTHING]])
      expect(beyond(compared(base, now, ...meant))).toEqual(lost.map(at => `${at} gone`).sort())
    expect(compared(base, now, ...lost).kind).toBe('within')
    expect(beyond(compared(now, base))).toEqual(lost.map(at => `${at} new`).sort())
    expect(compared(now, base, '付款 › 第 1 段').kind).toBe('within')
  })

  it('tells of another picture, comment, header and note, each in its place', () => {
    const base = text(withAll, hung(), more)
    expect(beyond(compared(base, text(withAll, hung('别的图'), more), '付款'))).toEqual([
      '付款 › 第 1 段 › 图片 content',
    ])
    expect(beyond(compared(base, text(withAll, hung(undefined, '还行'), more)))).toEqual([
      '付款 › 第 1 段 › 批注 content',
    ])
    const header = text(withAll, hung(undefined, undefined, '公开'), more)
    expect(beyond(compared(base, header, EVERYTHING))).toEqual(['页眉 › 第 1 段 content'])
    expect(compared(base, header, '页眉').kind).toBe('within')
    expect(
      beyond(compared(base, text(withAll, hung(undefined, undefined, undefined, '不含税'), more))),
    ).toEqual(['脚注 1 › 第 1 段 content'])
  })

  it('looks another way when a style it uses does, or the page is set up otherwise', () => {
    const styles = (heading: string, unused = '') => ({
      'word/styles.xml': `<w:styles><w:style w:styleId="H1"><w:name w:val="heading 1"/><w:basedOn w:val="N"/></w:style><w:style w:styleId="N"><w:name w:val="Normal"/><w:rPr>${heading}</w:rPr></w:style><w:style w:styleId="X"><w:name w:val="没用"/>${unused}</w:style></w:styles>`,
    })
    const base = text(BODY, styles('<w:sz w:val="24"/>'))
    expect(beyond(compared(base, text(BODY, styles('<w:sz w:val="28"/>')), EVERYTHING))).toEqual([
      '样式 Normal content',
    ])
    expect(
      compared(base, text(BODY, styles('<w:sz w:val="24"/>', '<w:rPr><w:b/></w:rPr>'))),
    ).toMatchObject({ kind: 'same' })
    const page = (width: string) => text([...BODY, `<w:sectPr><w:pgSz w:w="${width}"/></w:sectPr>`])
    expect(beyond(compared(page('11906'), page('16838')))).toEqual(['版面 1 content'])
    expect(compared(page('11906'), page('16838'), '版面 1').kind).toBe('within')
  })
})

describe('slides', () => {
  const picture = (id: string) =>
    `<p:pic><p:nvPicPr><p:cNvPr id="9" name="图片 1"/></p:nvPicPr><a:blip r:embed="${id}"/><p:spPr/></p:pic>`
  const table = (value: string) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="表格 1"/></p:nvGraphicFramePr><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>${value}</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame>`
  const one = shape('标题 1', '少等 5 分钟', '第二行')
  const two = shape('标题 1', '要多少钱') + table('450万')
  const three = shape('标题 1', '下一步')
  const parts: Parts = {
    'ppt/slides/_rels/slide1.xml.rels': relations(
      ['n', 'notesSlide', '../n.xml'],
      ['i', 'image', '../i.png'],
    ),
    'ppt/n.xml': `<p:notes>${shape('备注占位符', '先讲照片')}</p:notes>`,
    'ppt/i.png': '图的字节',
  }
  const base = slides([one + picture('i'), two, three], parts)

  it.each<[string, readonly string[], string[], string]>([
    [
      'another wording',
      [one.replace('5 分钟', '8 分钟') + picture('i'), two, three],
      ['第 1 张 › 标题 1 content'],
      '第 1 张',
    ],
    [
      'another cell',
      [one + picture('i'), two.replace('450万', '500万'), three],
      ['第 2 张 › 表格 1!A1 content'],
      '第 2 张 › 表格 1',
    ],
    [
      'a box more',
      [one + picture('i'), two, three + shape('框', '新的')],
      ['第 3 张 › 框 new'],
      '第 3 张',
    ],
    [
      'a box less',
      [one + picture('i'), two.replace(shape('标题 1', '要多少钱'), ''), three],
      ['第 2 张 › 标题 1 gone'],
      '第 2 张 › 标题 1',
    ],
    [
      'a box that stands elsewhere',
      [
        one + picture('i'),
        two,
        three.replace('<p:txBody>', '<p:spPr><a:off x="9"/></p:spPr><p:txBody>'),
      ],
      ['第 3 张 › 标题 1 looks'],
      '第 3 张',
    ],
    [
      'a slide that is hidden',
      [one + picture('i'), two, `<p:sld show="0">${three}</p:sld>`],
      ['第 3 张 content'],
      '第 3 张',
    ],
    ['a slide less', [one + picture('i'), three], ['第 2 张 gone'], '第 2 张'],
    [
      'a slide more',
      [one + picture('i'), two, shape('标题 1', '附录'), three],
      ['第 3 张 new'],
      '第 3 张',
    ],
  ])('with %s are told of there, and go through where it was meant', (_, now, found, place) => {
    const after = slides(now, parts)
    expect(beyond(compared(base, after))).toEqual(found)
    expect(compared(base, after, place).kind).toBe('within')
    expect(beyond(compared(base, after, '第 9 张'))).toEqual(found)
  })

  it('are told apart by most of what stands on them when one is put in and the next changes too', () => {
    const page = (title: string, says: string, number: string) =>
      shape('标题 1', title) +
      shape('正文 2', says) +
      shape('页脚 3', '云岭图书馆') +
      shape('页码 4', number)
    const base3 = slides([page('一', '甲', '1'), page('二', '乙', '2'), page('三', '丙', '3')])
    const now = [
      page('一', '甲', '1'),
      page('二', '乙', '2'),
      page('新', '丁', '3'),
      page('三', '丙', '4'),
    ]
    expect(beyond(compared(base3, slides(now)))).toEqual([
      '第 3 张 new',
      '第 4 张 › 页码 4 content',
    ])
  })

  it('have lost a picture unless it is named, and tell of another note', () => {
    const now = slides([one, two, three], parts)
    expect(beyond(compared(base, now, '第 1 张'))).toEqual(['第 1 张 › 图片 1 › 图片 gone'])
    expect(compared(base, now, '第 1 张', '第 1 张 › 图片 1 › 图片').kind).toBe('within')
    const notes = slides([one + picture('i'), two, three], {
      ...parts,
      'ppt/n.xml': `<p:notes>${shape('备注占位符', '先讲数字')}</p:notes>`,
    })
    expect(beyond(compared(base, notes))).toEqual(['第 1 张 › 备注 content'])
  })
})

describe('a file', () => {
  const core =
    (created: string, revision = '') =>
    (bytes: Uint8Array) => ({
      bytes,
      parts: {
        'docProps/core.xml': `<cp:coreProperties><dcterms:created>${created}</dcterms:created><cp:revision>${revision}</cp:revision></cp:coreProperties>`,
        '_rels/.rels': relations(
          ['a', 'officeDocument', 'word/document.xml'],
          ['b', 'core-properties', 'docProps/core.xml'],
        ),
      },
    })
  const made = (created: string, revision?: string) =>
    text(BODY, core(created, revision)(new Uint8Array()).parts)
  const at = Date.parse('2027-01-01T12:00:00Z')
  const alone = (now: Uint8Array, isNew = false) =>
    compareOffice({ now, isNew, meant: [], at }, LIMITS)

  it.each([
    ['2027-01-01T11:00:00Z', '1', 'new'],
    ['2027-01-01T11:00:00Z', '3', 'needs-base'],
    ['2026-12-20T00:00:00Z', '1', 'needs-base'],
    ['2013-12-23T23:15:00Z', '1', 'new'],
    ['', '', 'new'],
  ])(
    'created %s and saved %s times is %s when nobody says what it was made from',
    (created, revision, kind) => {
      expect(alone(made(created, revision)).kind).toBe(kind)
      expect(alone(made(created, revision), true).kind).toBe('new')
    },
  )

  it('is not compared when it or the other cannot be read, or they are of two kinds', () => {
    const locked = new Uint8Array(4096)
    locked.set([0xd0, 0xcf, 0x11, 0xe0])
    locked.set(Buffer.from('EncryptedPackage', 'utf16le'), 2048)
    expect(compared(text(BODY), locked)).toEqual({ kind: 'not-compared', why: 'encrypted' })
    expect(compared(locked, text(BODY))).toEqual({ kind: 'not-compared', why: 'base-unreadable' })
    expect(compared(slides([]), text(BODY))).toEqual({ kind: 'not-compared', why: 'other-kind' })
    const small = { ...LIMITS, entries: 2 }
    expect(compareOffice({ now: text(BODY), isNew: true, meant: [], at }, small)).toEqual({
      kind: 'not-compared',
      why: 'too-large',
    })
  })

  it('is broken when a part it points at is missing or is not well formed, unless it was before', () => {
    const missing = text(BODY, {}, [['x', 'image', 'x.png']])
    expect(alone(missing)).toEqual({
      kind: 'broken',
      faults: ['word/document.xml: word/x.png is missing'],
    })
    expect(compared(text(BODY), missing).kind).toBe('broken')
    const both = text(put(1, paragraph('首付五成。')), {}, [['x', 'image', 'x.png']])
    expect(compared(missing, both, '付款')).toMatchObject({
      kind: 'within',
      notices: [{ what: 'broken-before' }],
    })
    expect(alone(text(BODY, { 'word/settings.xml': '<w:settings>' })).kind).toBe('broken')
    expect(alone(new Uint8Array(9)).kind).toBe('broken')
  })

  it('is the same to the byte, or says that it was signed and is no more', () => {
    expect(compared(text(BODY), text(BODY))).toEqual({ kind: 'same', isToTheByte: true })
    const signed = text(BODY, {
      '_rels/.rels': relations(
        ['a', 'officeDocument', 'word/document.xml'],
        ['s', 'origin', 's.xml'],
      ),
      's.xml': '<s/>',
    })
    const now = editOffice(signed, [{ at: '付款 › 第 1 段', from: '三成', to: '五成' }], LIMITS)
    if (typeof now === 'string' || 'refused' in now) throw new Error('not edited')
    expect(compared(signed, now.bytes, '付款')).toMatchObject({
      kind: 'within',
      notices: [{ what: 'signature-lost', at: [] }],
    })
  })
})
