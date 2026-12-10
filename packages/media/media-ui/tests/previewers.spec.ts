// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DOCUMENT_TYPES } from '../src/model/document-types.ts'
import { PREVIEWERS, previewerOf } from '../src/view/preview/previewers.ts'

describe('预览器的表', () => {
  it('附件区收下的每一种文档类型都有一个预览器，一种类型只归一行', () => {
    expect(DOCUMENT_TYPES.filter(type => previewerOf(type) === undefined)).toEqual([])
    const named = PREVIEWERS.flatMap(previewer => previewer.mediaTypes)
    expect(new Set(named).size).toBe(named.length)
    expect(new Set(PREVIEWERS.map(previewer => previewer.id)).size).toBe(PREVIEWERS.length)
  })

  it('按媒体类型找：Markdown、HTML、文本、PDF 与 Office 各归各的；没有的类型没有预览器', () => {
    const idOf = (type: string) => previewerOf(type)?.id
    expect(
      ['text/markdown', 'text/html', 'text/plain', 'text/csv', 'application/json'].map(idOf),
    ).toEqual(['markdown', 'html', 'text', 'text', 'text'])
    expect(idOf('application/pdf')).toBe('pdf')
    expect(idOf('application/vnd.openxmlformats-officedocument.presentationml.presentation')).toBe(
      'office',
    )
    expect(idOf('application/zip')).toBeUndefined()
    expect(idOf('image/png')).toBeUndefined()
  })
})
