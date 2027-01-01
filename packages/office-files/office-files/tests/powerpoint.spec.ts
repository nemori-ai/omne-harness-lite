import { expect, it } from 'vitest'
import { relations, shape, slides } from '@omne-harness/office-files/testing'
import { said } from './said.ts'

it('tells each slide shape by shape, with its notes, in the order they are shown', () => {
  const parts = {
    'ppt/slides/_rels/slide1.xml.rels': relations([
      'n',
      'notesSlide',
      '../notesSlides/notesSlide1.xml',
    ]),
    'ppt/notesSlides/notesSlide1.xml': `<p:notes>${shape('备注占位符', '先讲照片')}</p:notes>`,
  }
  expect(
    said(
      slides(
        [shape('标题 1', '少等 5 分钟') + shape('标题 1', '副题'), '<p:sld show="0"/>'],
        parts,
      ),
    ),
  ).toEqual([
    '第 1 张 | slide',
    '第 1 张 › 标题 1 | 少等 5 分钟',
    '第 1 张 › 标题 1 (2) | 副题',
    '第 1 张 › 备注 | 先讲照片',
    '第 2 张 | slide, hidden',
  ])
})

it('tells a table row by row and a picture by what it is described as', () => {
  const cell = (text: string) =>
    `<a:tc><a:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`
  const table = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="表格 1"/></p:nvGraphicFramePr><a:tbl><a:tr>${cell('投入')}${cell('450万')}</a:tr></a:tbl></p:graphicFrame>`
  const picture =
    '<p:pic><p:nvPicPr><p:cNvPr id="3" name="图片 1" descr="门口排队"/></p:nvPicPr></p:pic>'
  expect(said(slides([table + picture]))).toEqual([
    '第 1 张 | slide',
    '第 1 张 › 表格 1!A1:B1 | 投入 | 450万',
    '第 1 张 › 图片 1 | picture: 门口排队',
  ])
})

it('tells a chart at the frame it stands in and the comments beside a slide, old ones and new', () => {
  const frame = (name: string, id: string) =>
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="${name}"/></p:nvGraphicFramePr><a:graphicData><c:chart r:id="${id}"/></a:graphicData></p:graphicFrame>`
  const parts = {
    'ppt/slides/_rels/slide1.xml.rels': relations(
      ['c', 'chart', '../charts/chart1.xml'],
      ['o', 'comments', '../comments/comment1.xml'],
      ['n', 'comments', '../comments/comment2.xml'],
      ['x', 'comments', 'http://example.invalid/c.xml', 'External'],
    ),
    'ppt/charts/chart1.xml':
      '<c:chartSpace><c:title><a:t>排队</a:t></c:title><c:barChart><c:ser><c:val><c:f>表!$B$2:$B$5</c:f></c:val></c:ser></c:barChart></c:chartSpace>',
    'ppt/comments/comment1.xml':
      '<p:cmLst><p:cm><p:text>换一张图</p:text></p:cm><p:cm><p:text>数字对吗</p:text></p:cm></p:cmLst>',
    'ppt/comments/comment2.xml':
      '<p188:cmLst><p188:cm><p188:txBody><a:p><a:r><a:t>好</a:t></a:r></a:p></p188:txBody></p188:cm></p188:cmLst>',
  }
  expect(said(slides([frame('图表 1', 'c') + frame('图表 2', 'none')], parts))).toEqual([
    '第 1 张 | slide',
    '第 1 张 › 图表 1 | chart (bar) "排队" of 表!$B$2:$B$5',
    '第 1 张 › 批注 | 换一张图',
    '第 1 张 › 批注 | 数字对吗',
    '第 1 张 › 批注 | 好',
  ])
})
