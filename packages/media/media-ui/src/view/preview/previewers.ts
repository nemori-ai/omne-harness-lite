import { lazy, type ComponentType, type ReactNode } from 'react'
import { OFFICE_TYPES } from '../../model/office-preview.ts'
import type { PrintDocument } from '../../model/preview-document.ts'
import { CsvPreview } from './csv-preview.tsx'
import { DiagramPreview } from './diagram-preview.tsx'
import { extensionOf } from './decoded.ts'
import { FallbackPreview } from './fallback-preview.tsx'
import { HtmlPreview } from './html-preview.tsx'
import { ImagePreview } from './image-preview.tsx'
import { JsonPreview } from './json-preview.tsx'
import { MarkdownPreview } from './markdown-preview.tsx'
import { PdfPreview } from './pdf-preview.tsx'
import type { PdfData } from './pdf-pages.tsx'
import { TextPreview } from './text-preview.tsx'

export type RunDocument = (
  document: Readonly<{ html: string; name: string; scope: string }>,
) => ReactNode

/** What every previewer is given: the verified bytes of the chosen version, and what the host offers. */
export type PreviewerProps = Readonly<{
  bytes: Uint8Array
  mediaType: string
  name: string
  openWeb?: ((url: string) => void) | undefined
  print?: PrintDocument | undefined
  pdfData?: PdfData | undefined
  identity: string
  delivered: boolean
  runDocument?: RunDocument | undefined
}>

/** How one kind of file is previewed. `opening` is said while a previewer that loads late is on its way. */
export type Previewer = Readonly<{
  id: string
  mediaTypes: readonly string[]
  view: ComponentType<PreviewerProps>
  opening?: string
}>

/** A file of no known kind is read to see whether it is text only when it is no larger than this. */
export const FALLBACK_LIMIT = 1_048_576

const MERMAID = 'text/vnd.mermaid'

const OfficePreview = lazy(async () => ({
  default: (await import('./office-preview.tsx')).OfficePreview,
}))

/** Every kind of file that has a preview, one row each; a new kind is a new row and a new file. */
export const PREVIEWERS: readonly Previewer[] = [
  { id: 'markdown', mediaTypes: ['text/markdown'], view: MarkdownPreview },
  { id: 'html', mediaTypes: ['text/html'], view: HtmlPreview },
  { id: 'text', mediaTypes: ['text/plain'], view: TextPreview },
  { id: 'csv', mediaTypes: ['text/csv'], view: CsvPreview },
  { id: 'json', mediaTypes: ['application/json'], view: JsonPreview },
  {
    id: 'image',
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'],
    view: ImagePreview,
  },
  { id: 'diagram', mediaTypes: [MERMAID], view: DiagramPreview },
  { id: 'pdf', mediaTypes: ['application/pdf'], view: PdfPreview },
  {
    id: 'office',
    mediaTypes: [...OFFICE_TYPES],
    view: OfficePreview,
    opening: '正在打开 Office 文件…',
  },
]

const FALLBACK: Previewer = { id: 'fallback', mediaTypes: [], view: FallbackPreview }

const NAMED: Readonly<Record<string, string>> = {
  gif: 'image/gif',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  md: 'text/markdown',
  markdown: 'text/markdown',
  mermaid: MERMAID,
  mmd: MERMAID,
}

/** The kinds a file stored as plain text may still be, by its name: those that are text themselves. */
const WORDS = new Set(['markdown', 'diagram'])

export type Chosen = Readonly<{ previewer: Previewer; mediaType: string }>

/** The previewer of a file: the row of its media type, else the row its name tells, else the fallback if small. */
export function previewerOf(mediaType: string, bytes: number, name = ''): Chosen | undefined {
  const row = (type: string) => PREVIEWERS.find(previewer => previewer.mediaTypes.includes(type))
  const stored = row(mediaType)
  if (stored !== undefined && stored.id !== 'text') return { previewer: stored, mediaType }
  const told = NAMED[extensionOf(name)]
  const named = told === undefined ? undefined : row(told)
  const fits = stored === undefined || (named !== undefined && WORDS.has(named.id))
  if (named !== undefined && told !== undefined && fits)
    return { previewer: named, mediaType: told }
  if (stored !== undefined) return { previewer: stored, mediaType }
  return bytes <= FALLBACK_LIMIT ? { previewer: FALLBACK, mediaType } : undefined
}
