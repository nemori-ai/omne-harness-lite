import { expect, it } from 'vitest'
import { document, paragraph, relations } from '@omne-harness/office-files/testing'
import { read, said } from './said.ts'

const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`

it('puts each paragraph and each row of a table under the heading above it', () => {
  const body = [
    paragraph('合同'),
    paragraph('付款方式', 'H1'),
    paragraph('首付三成。'),
    '<w:p/>',
    paragraph('余款验收后付清。'),
    `<w:tbl><w:tr>${cell('期')}${cell('比例')}</w:tr><w:tr>${cell('一')}${cell('30%')}</w:tr></w:tbl>`,
    paragraph('付款方式', 'H1'),
    paragraph('同上。'),
  ].join('')
  expect(said(document(body))).toEqual([
    '第 1 段 | 合同',
    '付款方式 | heading: 付款方式',
    '付款方式 › 第 1 段 | 首付三成。',
    '付款方式 › 第 3 段 | 余款验收后付清。',
    '付款方式 › 表 1!A1:B1 | 期 | 比例',
    '付款方式 › 表 1!A2:B2 | 一 | 30%',
    '付款方式 (2) | heading: 付款方式',
    '付款方式 (2) › 第 1 段 | 同上。',
  ])
})

it('marks what was put in, taken out, hidden and commented', () => {
  const run = (text: string, properties = '') => `<w:r>${properties}<w:t>${text}</w:t></w:r>`
  const body = `<w:p>${run('违约金')}<w:del><w:r><w:delText>5%</w:delText></w:r></w:del><w:ins>${run('10%')}</w:ins>${run('底价', '<w:rPr><w:vanish/></w:rPr>')}<w:r><w:commentReference w:id="7"/></w:r></w:p>`
  const parts = {
    'word/comments.xml':
      '<w:comments><w:comment w:id="7" w:author="陈晨"><w:p><w:r><w:t>太高</w:t></w:r></w:p></w:comment></w:comments>',
  }
  expect(said(document(body, parts, [['c', 'comments', 'comments.xml']]))).toEqual([
    '第 1 段 | 违约金[-5%-][+10%+][hidden 底价] [comment 陈晨: 太高]',
  ])
})

it('reads a box that is written twice for older programs once, and headers and notes on their own', () => {
  const box = (tag: string) =>
    `<mc:${tag}><w:pict><w:txbxContent>${paragraph('框里')}</w:txbxContent></w:pict></mc:${tag}>`
  const body = `<w:p><w:r><mc:AlternateContent>${box('Choice')}${box('Fallback')}</mc:AlternateContent></w:r><w:r><w:t>正文</w:t></w:r></w:p>`
  const parts = { 'word/header1.xml': `<w:hdr>${paragraph('内部')}</w:hdr>` }
  expect(said(document(body, parts, [['h', 'header', 'header1.xml']]))).toEqual([
    '文本框 1 | 框里',
    '第 1 段 | 正文',
    '页眉 › 第 1 段 | 内部',
  ])
})

it('counts pictures it does not read and never follows a relation out of the package', () => {
  const file = document(`<w:p><w:r><w:drawing><a:blip r:link="x"/></w:drawing></w:r></w:p>`, {
    'word/_rels/document.xml.rels': relations(
      ['x', 'image', 'http://example.invalid/a.png', 'External'],
      ['h', 'header', 'http://example.invalid/h.xml', 'External'],
    ),
  })
  expect(read(file)).toMatchObject({ sections: [], unread: [{ what: 'pictures', count: 1 }] })
})

it('keeps what a cell says before and after a table that stands in it', () => {
  const inner = `<w:tbl><w:tr>${cell('里')}</w:tr></w:tbl>`
  const outer = `<w:tc>${paragraph('前')}${inner}${paragraph('后')}</w:tc>`
  expect(said(document(`<w:tbl><w:tr>${outer}${cell('旁')}</w:tr></w:tbl>`))).toEqual([
    '表 1 内表!A1 | 里',
    '表 1!A1:B1 | 前 后 | 旁',
  ])
})
