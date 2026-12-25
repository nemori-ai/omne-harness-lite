export type FileKind = Readonly<{ mediaType: string; text: boolean }>

type Row = Readonly<{
  mediaType: string
  text: boolean
  storable?: readonly string[]
  shownOnly?: readonly string[]
  label?: string
}>

const OFFICE = 'application/vnd.openxmlformats-officedocument'

const ROWS: readonly Row[] = [
  { mediaType: 'text/plain', text: true, storable: ['txt'], label: '文本' },
  { mediaType: 'text/markdown', text: true, storable: ['md', 'markdown'], label: 'Markdown 文本' },
  { mediaType: 'text/html', text: true, storable: ['html', 'htm'], label: '网页' },
  { mediaType: 'text/csv', text: true, storable: ['csv'], label: 'CSV 表格' },
  { mediaType: 'application/json', text: true, storable: ['json'], label: 'JSON 数据' },
  { mediaType: 'application/pdf', text: false, storable: ['pdf'], label: 'PDF 文档' },
  {
    mediaType: `${OFFICE}.wordprocessingml.document`,
    text: false,
    storable: ['docx'],
    label: 'Word 文档',
  },
  {
    mediaType: `${OFFICE}.spreadsheetml.sheet`,
    text: false,
    storable: ['xlsx'],
    label: 'Excel 表格',
  },
  {
    mediaType: `${OFFICE}.presentationml.presentation`,
    text: false,
    storable: ['pptx'],
    label: 'PowerPoint 演示文稿',
  },
  { mediaType: 'image/png', text: false, storable: ['png'] },
  { mediaType: 'image/jpeg', text: false, storable: ['jpg', 'jpeg'] },
  { mediaType: 'image/webp', text: false, storable: ['webp'] },
  { mediaType: 'image/gif', text: false, storable: ['gif'] },
  { mediaType: 'image/svg+xml', text: true, shownOnly: ['svg'] },
  { mediaType: 'audio/wav', text: false, storable: ['wav'] },
  { mediaType: 'audio/mpeg', text: false, storable: ['mp3'] },
  { mediaType: 'video/mp4', text: false, storable: ['mp4'], shownOnly: ['m4v'] },
  { mediaType: 'video/quicktime', text: false, storable: ['mov'] },
  { mediaType: 'video/webm', text: false, storable: ['webm'] },
  { mediaType: 'text/vnd.mermaid', text: true, shownOnly: ['mermaid', 'mmd'] },
  { mediaType: 'application/yaml', text: true, shownOnly: ['yaml', 'yml'] },
  { mediaType: 'application/xml', text: true, shownOnly: ['xml'] },
  { mediaType: 'application/x-sh', text: true, shownOnly: ['sh'] },
  { mediaType: 'text/x-python', text: true, shownOnly: ['py'] },
  { mediaType: 'text/javascript', text: true, shownOnly: ['js', 'mjs'] },
  { mediaType: 'text/x-typescript', text: true, shownOnly: ['ts'] },
  { mediaType: 'text/css', text: true, shownOnly: ['css'] },
]

const KINDS: ReadonlyMap<string, FileKind> = new Map(
  ROWS.flatMap(({ mediaType, text, storable = [], shownOnly = [] }) => {
    const kind = Object.freeze({ mediaType, text })
    return [...storable, ...shownOnly].map(extension => [extension, kind] as const)
  }),
)
const STORED: ReadonlyMap<string, string> = new Map(
  ROWS.flatMap(({ mediaType, storable = [] }) =>
    storable.map(extension => [extension, mediaType] as const),
  ),
)
const LABELS: ReadonlyMap<string, string> = new Map(
  ROWS.flatMap(({ mediaType, label }) =>
    label === undefined ? [] : [[mediaType, label] as const],
  ),
)
const FAMILY_LABELS: ReadonlyMap<string, string> = new Map([
  ['image', '图片'],
  ['audio', '音频'],
  ['video', '视频'],
])

const baseOf = (path: string): string => path.split(/[\\/]/u).at(-1) ?? ''

export function extensionOf(path: string): string {
  const name = baseOf(path)
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at + 1).toLowerCase()
}

export const kindOf = (extension: string): FileKind | undefined => KINDS.get(extension)

/** None: a file of this extension is kept as bytes of no known type, whatever `kindOf` says of it. */
export const storedTypeOf = (extension: string): string | undefined => STORED.get(extension)

export const labelOf = (mediaType: string): string =>
  LABELS.get(mediaType) ??
  FAMILY_LABELS.get(mediaType.slice(0, mediaType.indexOf('/'))) ??
  mediaType

const LANGUAGE_OF_NAME: ReadonlyMap<string, string> = new Map([
  ['dockerfile', 'docker'],
  ['makefile', 'make'],
  ['gemfile', 'ruby'],
  ['rakefile', 'ruby'],
])
const LANGUAGE_OF_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['mmd', 'mermaid'],
  ['txt', ''],
  ['text', ''],
  ['log', ''],
])

export function languageOf(path: string): string {
  const extension = extensionOf(path)
  return (
    LANGUAGE_OF_NAME.get(baseOf(path).toLowerCase()) ??
    LANGUAGE_OF_EXTENSION.get(extension) ??
    extension
  )
}
