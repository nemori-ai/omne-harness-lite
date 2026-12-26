import { extensionOf, kindOf, labelOf, languageOf, storedTypeOf } from '@omne-harness/file-kind'
import { expect, it } from 'vitest'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

/** Every extension the table knows: what it is, whether it is text, and what it may be kept as. */
const EVERY: readonly (readonly [string, string, boolean, string | undefined])[] = [
  ['txt', 'text/plain', true, 'text/plain'],
  ['md', 'text/markdown', true, 'text/markdown'],
  ['markdown', 'text/markdown', true, 'text/markdown'],
  ['html', 'text/html', true, 'text/html'],
  ['htm', 'text/html', true, 'text/html'],
  ['csv', 'text/csv', true, 'text/csv'],
  ['json', 'application/json', true, 'application/json'],
  ['pdf', 'application/pdf', false, 'application/pdf'],
  ['docx', DOCX, false, DOCX],
  ['xlsx', XLSX, false, XLSX],
  ['pptx', PPTX, false, PPTX],
  ['png', 'image/png', false, 'image/png'],
  ['jpg', 'image/jpeg', false, 'image/jpeg'],
  ['jpeg', 'image/jpeg', false, 'image/jpeg'],
  ['webp', 'image/webp', false, 'image/webp'],
  ['gif', 'image/gif', false, 'image/gif'],
  ['svg', 'image/svg+xml', true, undefined],
  ['wav', 'audio/wav', false, 'audio/wav'],
  ['mp3', 'audio/mpeg', false, 'audio/mpeg'],
  ['mp4', 'video/mp4', false, 'video/mp4'],
  ['m4v', 'video/mp4', false, undefined],
  ['mov', 'video/quicktime', false, 'video/quicktime'],
  ['webm', 'video/webm', false, 'video/webm'],
  ['mermaid', 'text/vnd.mermaid', true, undefined],
  ['mmd', 'text/vnd.mermaid', true, undefined],
  ['yaml', 'application/yaml', true, undefined],
  ['yml', 'application/yaml', true, undefined],
  ['xml', 'application/xml', true, undefined],
  ['sh', 'application/x-sh', true, undefined],
  ['py', 'text/x-python', true, undefined],
  ['js', 'text/javascript', true, undefined],
  ['mjs', 'text/javascript', true, undefined],
  ['ts', 'text/x-typescript', true, undefined],
  ['css', 'text/css', true, undefined],
]

it.each(EVERY)('.%s is %s, text %s, and is kept as %s', (extension, mediaType, text, stored) => {
  expect(kindOf(extension)).toEqual({ mediaType, text })
  expect(storedTypeOf(extension)).toBe(stored)
})

it.each(['', 'zip', 'exe', 'MD', '.md', 'constructor', '__proto__', 'a`b'])(
  'says nothing of the extension %j, and keeps it as no known type',
  extension => {
    expect(kindOf(extension)).toBeUndefined()
    expect(storedTypeOf(extension)).toBeUndefined()
  },
)

it('reads the extension from the last segment of a path, lower case; a leading dot starts none', () => {
  expect(
    ['a.PNG', '/x/b.tar.gz', 'c:\\d\\e.Md', 'x.d/file', 'README', '.env', '.a.json', 'a.', ''].map(
      extensionOf,
    ),
  ).toEqual(['png', 'gz', 'md', '', '', '', 'json', '', ''])
})

it('calls a type by its own word, else by the word of its family, else by itself', () => {
  expect(
    [
      'text/plain',
      'text/markdown',
      'text/html',
      'text/csv',
      'application/json',
      'application/pdf',
      DOCX,
      XLSX,
      PPTX,
      'image/avif',
      'audio/flac',
      'video/x-matroska',
      'application/zip',
      'text/css',
      'constructor',
    ].map(type => labelOf(type)),
  ).toEqual([
    '文本',
    'Markdown 文本',
    '网页',
    'CSV 表格',
    'JSON 数据',
    'PDF 文档',
    'Word 文档',
    'Excel 表格',
    'PowerPoint 演示文稿',
    '图片',
    '音频',
    '视频',
    '文件',
    '文本',
    '文件',
  ])
})

it('reads the language from the extension or from the few whole names that have none; words have none', () => {
  expect(
    ['settings.yaml', 'a/b/main.PY', 'flow.mermaid', 'flow.mmd', 'x.a`b', 'constructor.rs'].map(
      languageOf,
    ),
  ).toEqual(['yaml', 'py', 'mermaid', 'mermaid', 'a`b', 'rs'])
  expect(['Dockerfile', 'src/Makefile', 'Gemfile', 'rakefile'].map(languageOf)).toEqual([
    'docker',
    'make',
    'ruby',
    'ruby',
  ])
  expect(
    ['notes.txt', 'a.text', 'run.log', 'README', '.env', 'constructor'].map(languageOf),
  ).toEqual(['', '', '', '', '', ''])
})

it.each([
  ['application/octet-stream', '结算流程.excalidraw', '文件'],
  ['application/octet-stream', 'main.ts', '文本'],
  ['application/octet-stream', '周报.docx', 'Word 文档'],
  ['application/octet-stream', '会议.mp4', '视频'],
  ['application/octet-stream', undefined, '文件'],
  ['text/plain', '结算流程.excalidraw', '文本'],
  ['image/svg+xml', 'a.svg', '图片'],
])('a file of %s named %s is called %s: never the media type itself', (type, name, said) => {
  expect(labelOf(type, name)).toBe(said)
})
