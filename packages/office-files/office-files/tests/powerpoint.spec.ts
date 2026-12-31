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
    'ppt/notesSlides/notesSlide1.xml': `<p:notes>${shape('备注占位符', '先讲照片')}${shape('页码', '1')}</p:notes>`,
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
