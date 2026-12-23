// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { csvRows } from '../src/model/csv.ts'
import { jsonLayout } from '../src/model/json-layout.ts'
import { languageOf } from '../src/view/preview/decoded.ts'
import { DOCUMENT_TYPES } from '../src/model/document-types.ts'
import { FALLBACK_LIMIT, PREVIEWERS, previewerOf } from '../src/view/preview/previewers.ts'

describe('预览器的表', () => {
  const idOf = (type: string, bytes = 10, name = '') => previewerOf(type, bytes, name)?.previewer.id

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

  it('存成未知类型的文件按名字的扩展名认：GIF、SVG 与图片归图片，Markdown 归 Markdown；存下的类型认得时不看名字', () => {
    const unknown = 'application/octet-stream'
    expect(
      ['a.gif', 'a.SVG', 'a.png', 'a.md', 'a.zip'].map(name => idOf(unknown, 10, name)),
    ).toEqual(['image', 'image', 'image', 'markdown', 'fallback'])
    expect(previewerOf(unknown, 5_000_000, 'big.gif')?.mediaType).toBe('image/gif')
    expect(idOf('image/svg+xml')).toBe('image')
    expect(idOf('text/csv', 10, 'a.gif')).toBe('csv')
    expect(['flow.mermaid', 'flow.mmd'].map(name => idOf('text/plain', 10, name))).toEqual([
      'diagram',
      'diagram',
    ])
    expect(idOf(unknown, 10, 'flow.mmd')).toBe('diagram')
    expect(idOf('text/plain', 10, 'notes.txt')).toBe('text')
    expect(['notes.png', 'a.svg', 'a.gif'].map(name => idOf('text/plain', 10, name))).toEqual([
      'text',
      'text',
      'text',
    ])
    expect(idOf('text/plain', 10, 'a.md')).toBe('markdown')
  })

  it('名字只补认图片、Markdown 与图表：没有类型的网页、表格、JSON、PDF、Office 与录像照旧归兜底，存成纯文本的照旧当文字', () => {
    const names = [
      'a.html',
      'a.csv',
      'a.json',
      'a.pdf',
      'a.docx',
      'a.xlsx',
      'a.mp4',
      'a.yaml',
      '.md',
    ]
    expect(names.map(name => idOf('application/octet-stream', 10, name))).toEqual(
      names.map(() => 'fallback'),
    )
    expect(names.map(name => idOf('text/plain', 10, name))).toEqual(names.map(() => 'text'))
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

describe('按名字认语言', () => {
  it('取扩展名；没有扩展名的几个名字按名字认；纯文字的名字不是代码', () => {
    expect(['settings.yaml', 'a/b/main.PY', 'Dockerfile', 'Makefile'].map(languageOf)).toEqual([
      'yaml',
      'py',
      'docker',
      'make',
    ])
    expect(['flow.mermaid', 'flow.mmd'].map(languageOf)).toEqual(['mermaid', 'mermaid'])
    expect(['notes.txt', 'run.log', 'README', '.env'].map(languageOf)).toEqual(['', '', '', ''])
  })
})
