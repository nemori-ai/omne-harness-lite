// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { csvRows } from '../src/model/csv.ts'
import { jsonLayout } from '../src/model/json-layout.ts'
import { DOCUMENT_TYPES } from '../src/model/document-types.ts'
import { FALLBACK_LIMIT, PREVIEWERS, previewerOf } from '../src/view/preview/previewers.ts'

describe('预览器的表', () => {
  const idOf = (type: string, bytes = 10) => previewerOf(type, bytes)?.id

  it('附件区收下的每一种文档类型都有自己的预览器，一种类型只归一行', () => {
    expect(DOCUMENT_TYPES.filter(type => idOf(type) === 'fallback')).toEqual([])
    const named = PREVIEWERS.flatMap(previewer => previewer.mediaTypes)
    expect(new Set(named).size).toBe(named.length)
    expect(new Set(PREVIEWERS.map(previewer => previewer.id)).size).toBe(PREVIEWERS.length)
  })

  it('按媒体类型找：Markdown、HTML、文本、CSV、JSON、图片、PDF 与 Office 各归各的', () => {
    expect(
      ['text/markdown', 'text/html', 'text/plain', 'text/csv', 'application/json'].map(type =>
        idOf(type),
      ),
    ).toEqual(['markdown', 'html', 'text', 'csv', 'json'])
    expect(['image/png', 'image/jpeg', 'image/webp', 'image/gif'].map(type => idOf(type))).toEqual([
      'image',
      'image',
      'image',
      'image',
    ])
    expect(idOf('application/pdf')).toBe('pdf')
    expect(idOf('application/vnd.openxmlformats-officedocument.presentationml.presentation')).toBe(
      'office',
    )
  })

  it('表里没有的类型归兜底，只在不超过上限时；超过的没有预览器，也就不去读', () => {
    expect(idOf('application/x-yaml', FALLBACK_LIMIT)).toBe('fallback')
    expect(idOf('application/octet-stream', 1)).toBe('fallback')
    expect(idOf('application/zip', FALLBACK_LIMIT + 1)).toBeUndefined()
    expect(idOf('application/pdf', FALLBACK_LIMIT + 1)).toBe('pdf')
  })
})

describe('CSV 的行', () => {
  it('引号里的逗号、换行与成对的引号都留在一格里；两种换行都认，末尾的换行不多出一行', () => {
    expect(csvRows('a,b\r\n"x, y","他说 ""好"""\n"两\n行",\n')).toEqual([
      ['a', 'b'],
      ['x, y', '他说 "好"'],
      ['两\n行', ''],
    ])
    expect(csvRows('')).toEqual([])
    expect(csvRows('单格')).toEqual([['单格']])
  })
})

describe('CSV 的边角', () => {
  it('空行不算一行；单独的回车也分行；末行只有一对引号也是一行', () => {
    expect(csvRows('a\n\nb\n\n')).toEqual([['a'], ['b']])
    expect(csvRows('\n')).toEqual([])
    expect(csvRows('a\rb')).toEqual([['a'], ['b']])
    expect(csvRows('a\n""')).toEqual([['a'], ['']])
  })
})

describe('JSON 的排版', () => {
  it('只动空白：大整数、数字的写法、重复的键与串里的括号都照原样', () => {
    const text =
      '{"id":12345678901234567890,"price":1.0,"a":1,"a":2,"s":"{[,:]} \\" x","e":[],"o":{ }}'
    expect(jsonLayout(text)).toBe(
      [
        '{',
        '  "id": 12345678901234567890,',
        '  "price": 1.0,',
        '  "a": 1,',
        '  "a": 2,',
        '  "s": "{[,:]} \\" x",',
        '  "e": [],',
        '  "o": {}',
        '}',
      ].join('\n'),
    )
    expect(jsonLayout('{"a":')).toBeNull()
  })
})
