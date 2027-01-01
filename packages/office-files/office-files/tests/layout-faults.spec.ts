import { layoutFaults, type LaidPage, type Run } from '@omne-harness/office-files'
import {
  document,
  paragraph,
  relations,
  sheetXml,
  slides,
  workbook,
  type Parts,
} from '@omne-harness/office-files/testing'
import { describe, expect, it } from 'vitest'
import { slideFrames } from '../src/frames.ts'
import { openPackage } from '../src/package.ts'
import { LIMITS } from './said.ts'

const EMU = 12_700
type Placed = Readonly<{
  name: string
  words?: string
  at?: readonly number[]
  more?: string
  body?: string
  ph?: string
}>
const xfrm = ([x, y, width, height]: readonly number[], more = '') =>
  `<a:xfrm${more}><a:off x="${String(x! * EMU)}" y="${String(y! * EMU)}"/><a:ext cx="${String(width! * EMU)}" cy="${String(height! * EMU)}"/></a:xfrm>`
const boxed = ({ name, words = '', at, more = '', body = '', ph }: Placed) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1" name="${name}"/><p:nvPr>${ph ?? ''}</p:nvPr></p:nvSpPr><p:spPr>${at === undefined ? '' : xfrm(at, more)}</p:spPr><p:txBody><a:bodyPr${body}</a:bodyPr><a:p><a:r><a:t>${words}</a:t></a:r></a:p></p:txBody></p:sp>`
const pictureAt = (name: string, at: readonly number[]) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="9" name="${name}"/></p:nvPicPr><p:spPr>${xfrm(at)}</p:spPr></p:pic>`
const slide = (inside: string, parts: Parts = {}) =>
  slides([`<p:cSld><p:spTree>${inside}</p:spTree></p:cSld>`], parts)

const run = (
  text: string,
  x: number,
  y: number,
  width: number,
  height = 20,
  contrast?: number,
): Run => ({
  text,
  box: { x, y, width, height },
  ...(contrast !== undefined && { contrast }),
})
const page = (...runs: Run[]): LaidPage => ({ number: 1, width: 960, height: 540, runs })
function faults(bytes: Uint8Array, ...pages: LaidPage[]) {
  const made = layoutFaults(bytes, pages, LIMITS)
  if (typeof made === 'string') throw new Error(made)
  return { found: made.found.map(({ at, says }) => `${at}: ${says}`), unmeasured: made.unmeasured }
}
const open = { body: '>' }
const TITLE = boxed({ name: '标题', words: '少等五分钟', at: [100, 100, 200, 40], ...open })

describe('the words of a slide', () => {
  it('are well where they stand in their box, and may reach over it by little', () => {
    expect(faults(slide(TITLE), page(run('少等五分钟', 110, 110, 100)))).toEqual({
      found: [],
      unmeasured: [],
    })
    expect(faults(slide(TITLE), page(run('少等五分钟', 110, 124, 100))).found).toEqual([])
  })

  it.each<[string, Run, string]>([
    ['below', run('少等五分钟', 110, 150, 100), 'its words leave it: 30 pt at the bottom'],
    ['above', run('少等五分钟', 110, 80, 100), 'its words leave it: 20 pt at the top'],
    ['at the right', run('少等五分钟', 110, 110, 240), 'its words leave it: 50 pt at the right'],
    ['at the left', run('少等五分钟', 60, 110, 100), 'its words leave it: 40 pt at the left'],
    ['the page', run('少等五分钟', 900, 110, 100), 'its words leave the page: 40 pt at the right'],
  ])('are told of when they leave it %s', (_, placed, says) => {
    expect(faults(slide(TITLE), page(placed)).found).toEqual([`第 1 张 › 标题: ${says}`])
  })

  it.each([
    ['grows with its words', { body: '><a:spAutoFit/>' }],
    ['is turned', { ...open, more: ' rot="5400000"' }],
    ['is written downwards', { body: ' vert="eaVert">' }],
  ])('are not measured against a box that %s', (_, more) => {
    const made = slide(boxed({ name: '框', words: '字', at: [100, 100, 200, 40], ...more }))
    expect(faults(made, page(run('字', 110, 200, 20))).found).toEqual([])
    expect(faults(made, page(run('字', 110, 560, 20))).found).toHaveLength(1)
  })

  it('stand where the layout says, or the master, when the slide says nothing', () => {
    const ph = (type: string, more = '') => `<p:ph type="${type}"${more}/>`
    const layout = boxed({ name: 'a', at: [10, 20, 30, 40], ph: ph('body', ' idx="7"'), ...open })
    const master = boxed({ name: 'b', at: [50, 60, 70, 80], ph: ph('title'), ...open })
    const made = slide(
      boxed({ name: '正文', words: '甲', ph: '<p:ph idx="7"/>', ...open }) +
        boxed({ name: '标题', words: '乙', ph: ph('ctrTitle'), ...open }) +
        boxed({ name: '页码', words: '丙', ph: ph('sldNum'), ...open }),
      {
        'ppt/slides/_rels/slide1.xml.rels': relations(['l', 'slideLayout', '../layouts/l.xml']),
        'ppt/layouts/l.xml': `<p:sldLayout><p:cSld><p:spTree>${layout}</p:spTree></p:cSld></p:sldLayout>`,
        'ppt/layouts/_rels/l.xml.rels': relations(['m', 'slideMaster', '../masters/m.xml']),
        'ppt/masters/m.xml': `<p:sldMaster><p:cSld><p:spTree>${master}</p:spTree></p:cSld></p:sldMaster>`,
      },
    )
    const pack = openPackage(made, LIMITS)
    if (typeof pack === 'string') throw new Error(pack)
    expect(slideFrames(pack)[0]!.frames.map(({ at, box }) => [at, Object.values(box)])).toEqual([
      ['第 1 张 › 正文', [10, 20, 30, 40]],
      ['第 1 张 › 标题', [50, 60, 70, 80]],
    ])
  })

  it('stand where their group puts them, however deep', () => {
    const group = (inside: string) =>
      `<p:grpSp><p:grpSpPr><a:xfrm><a:off x="${String(100 * EMU)}" y="0"/><a:ext cx="${String(200 * EMU)}" cy="${String(100 * EMU)}"/><a:chOff x="0" y="0"/><a:chExt cx="${String(100 * EMU)}" cy="${String(100 * EMU)}"/></a:xfrm></p:grpSpPr>${inside}</p:grpSp>`
    const inner = boxed({ name: '框', words: '字', at: [10, 10, 20, 20], ...open })
    const boxOf = (made: Uint8Array) => {
      const pack = openPackage(made, LIMITS)
      if (typeof pack === 'string') throw new Error(pack)
      return Object.values(slideFrames(pack)[0]!.frames[0]!.box)
    }
    expect(boxOf(slide(group(inner)))).toEqual([120, 10, 40, 20])
    expect(boxOf(slide(group(group(inner))))).toEqual([340, 10, 80, 20])
  })

  it('are told of when they stand on others, and when something covers them', () => {
    const other = boxed({ name: '副题', words: '三家试过', at: [100, 110, 200, 40], ...open })
    const both = page(run('少等五分钟', 110, 110, 100), run('三家试过', 110, 118, 80))
    expect(faults(slide(TITLE + other), both).found).toEqual([
      '第 1 张 › 标题: its words and those of 第 1 张 › 副题 stand on each other',
    ])
    const apart = page(run('少等五分钟', 110, 105, 100), run('三家试过', 110, 127, 80))
    expect(faults(slide(TITLE + other), apart).found).toEqual([])
    const picture = pictureAt('图片', [90, 90, 300, 100])
    const words = page(run('少等五分钟', 110, 110, 100))
    expect(faults(slide(TITLE + picture), words).found).toEqual([
      '第 1 张 › 标题: its words are covered by 第 1 张 › 图片',
    ])
    expect(faults(slide(picture + TITLE), words).found).toEqual([])
  })

  it('are told of when they hardly stand off: the worst, and how many more', () => {
    const made = slide(
      boxed({ name: '框', words: '深色浅色淡色12|', at: [0, 0, 900, 100], ...open }),
    )
    const runs = [
      run('深色', 10, 10, 24, 12, 9),
      run('浅色', 40, 10, 24, 12, 3.9),
      run('淡色', 70, 10, 24, 12, 1.5),
      run('12', 100, 10, 24, 24, 2.8),
      run('|', 130, 10, 2, 12, 1),
    ]
    expect(faults(made, page(...runs)).found).toEqual([
      '第 1 张 › 框: "淡色" hardly stands off from what is behind it (1.5 to 1), and 1 more',
    ])
  })

  it.each([
    ['下降至 4', '分钟', '4 / 分钟'],
    ['投入 45', '0 万', '45 / 0'],
    ['下降至 4 分钟', '之后', undefined],
    ['共 3', '层楼', undefined],
  ])('are told of when a number is parted: %s, %s', (first, second, said) => {
    const made = slide(boxed({ name: '框', words: first + second, at: [0, 0, 900, 200], ...open }))
    const { found } = faults(made, page(run(first, 10, 10, 100), run(second, 10, 34, 50)))
    expect(found).toEqual(
      said === undefined
        ? []
        : [`第 1 张 › 框: ${JSON.stringify(said)}: a number is parted at the end of a line`],
    )
    const beside = page(run(first, 10, 10, 100), run(second, 110, 10, 50))
    expect(faults(made, beside).found).toEqual([])
  })

  it('of boxes that were not found again are named, and the others are measured', () => {
    const other = boxed({ name: '副题', words: '别的字', at: [0, 300, 200, 40], ...open })
    const words = page(run('少等', 110, 110, 40), run('•', 90, 110, 5), run('五分钟', 150, 150, 60))
    expect(faults(slide(TITLE + other), words)).toEqual({
      found: ['第 1 张 › 标题: its words leave it: 30 pt at the bottom'],
      unmeasured: ['第 1 张 › 副题'],
    })
  })

  it('are looked for on the slides that are shown', () => {
    const of = (words: string) =>
      `<p:cSld><p:spTree>${boxed({ name: '框', words, at: [0, 0, 100, 20], ...open })}</p:spTree></p:cSld>`
    const made = slides([`<p:sld show="0">${of('藏')}</p:sld>`, of('见')])
    expect(faults(made, page(run('见', 10, 90, 20))).found).toEqual([
      '第 2 张 › 框: its words leave it: 90 pt at the bottom',
    ])
  })
})

it('tells of a text which page words leave, and no unit that begins the next line', () => {
  const made = document(paragraph('字'))
  expect(
    faults(
      made,
      { ...page(run('很长', 900, 10, 100)), number: 3 },
      page(run('至 4', 10, 10, 90), run('分钟', 10, 34, 40)),
    ).found,
  ).toEqual(['第 3 页: words leave the page: 40 pt at the right'])
  expect(faults(made, page(run('投 45', 10, 10, 90), run('0 万', 10, 34, 40))).found).toHaveLength(
    1,
  )
})

it('judges no colours of a text whose changes are tracked: they are those of the program', () => {
  const pale = page(run('3045', 100, 100, 40, 12, 2.6))
  expect(faults(document(paragraph('3045')), pale).found).toHaveLength(1)
  const change = '<w:p><w:ins w:id="1"><w:r><w:t>45</w:t></w:r></w:ins></w:p>'
  const { found, unmeasured } = faults(document(change), pale)
  expect([found, unmeasured.length]).toEqual([[], 1])
})

it('takes a single letter for pale only when it plainly is', () => {
  const said = (text: string, contrast: number) =>
    faults(document(paragraph(text)), page(run(text, 100, 100, 40, 12, contrast))).found.length
  expect([said('年', 3.7), said('年', 2.5), said('年份', 3.7)]).toEqual([0, 1, 1])
})

it('tells of numbers that do not fit their column, by what stands beside them', () => {
  const made = workbook([['表', sheetXml([['合计', 1]])]])
  expect(
    faults(made, page(run('合计', 10, 10, 40), run('###', 60, 10, 20), run('#', 90, 10, 9))).found,
  ).toEqual([': a number beside "合计" does not fit its column and is shown as ###'])
  expect(faults(made, page(run('####', 60, 10, 20))).found).toEqual([
    ': a number does not fit its column and is shown as ###',
  ])
})

it('says when the file cannot be read', () => {
  expect(layoutFaults(new Uint8Array(9), [], LIMITS)).toBe('damaged')
})
