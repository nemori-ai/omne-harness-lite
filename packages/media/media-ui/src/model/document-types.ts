/** A file picker may leave the MIME type empty. The server checks the bytes on upload. */
const OFFICE = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const DOCUMENTS: Readonly<Record<string, string>> = {
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  csv: 'text/csv',
  json: 'application/json',
  pdf: 'application/pdf',
  ...OFFICE,
}

export const DOCUMENT_TYPES = Object.values(DOCUMENTS)

export function documentType(name: string): string | undefined {
  const extension = name.split('.').at(-1)?.toLowerCase()
  return extension && Object.hasOwn(DOCUMENTS, extension) ? DOCUMENTS[extension] : undefined
}

const KIND_NAMES: Readonly<Record<string, string>> = {
  [OFFICE.docx]: 'Word 文档',
  [OFFICE.xlsx]: 'Excel 表格',
  [OFFICE.pptx]: 'PowerPoint 演示文稿',
  'application/pdf': 'PDF 文档',
  'text/plain': '文本',
  'text/markdown': 'Markdown 文本',
  'text/html': '网页',
  'text/csv': 'CSV 表格',
  'application/json': 'JSON 数据',
}

const FAMILY_NAMES: Readonly<Record<string, string>> = {
  image: '图片',
  audio: '音频',
  video: '视频',
}

/** What kind of file a media type is, in words a person reads; the media type itself when there are none. */
export function kindName(mediaType: string): string {
  const family = mediaType.slice(0, mediaType.indexOf('/'))
  return KIND_NAMES[mediaType] ?? FAMILY_NAMES[family] ?? mediaType
}

const VIDEO_NAMES: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
}

/** The video type a file plays as: its own, or for a file kept with no type the one its name tells. */
export function videoTypeOf(mediaType: string, name: string | undefined): string | null {
  if (mediaType.startsWith('video/')) return mediaType
  if (mediaType !== 'application/octet-stream' || name === undefined) return null
  const at = name.lastIndexOf('.')
  return at <= 0 ? null : (VIDEO_NAMES[name.slice(at + 1).toLowerCase()] ?? null)
}
