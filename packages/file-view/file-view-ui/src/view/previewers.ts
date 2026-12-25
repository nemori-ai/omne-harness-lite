import { extensionOf, kindOf } from '@omne-harness/file-kind'
import type { FileSource, SourceFacts } from '@omne-harness/file-view-contract'
import { lazy, type ComponentType } from 'react'
import type { FileViewHost } from '../host.ts'
import { OFFICE_TYPES } from '../model/office-preview.ts'
import { CsvPreview } from './csv-preview.tsx'
import { DiagramPreview } from './diagram-preview.tsx'
import { HtmlPreview } from './html-preview.tsx'
import { ImagePreview } from './image-preview.tsx'
import { JsonPreview } from './json-preview.tsx'
import { MarkdownPreview } from './markdown-preview.tsx'
import { PdfPreview } from './pdf-preview.tsx'
import { VideoPreview } from './video-preview.tsx'

/** What every previewer is given: the file, its bytes checked to be the version the facts name, and what the host offers. */
export type PreviewerProps = Readonly<{
  source: FileSource
  facts: SourceFacts
  bytes: Uint8Array
  mediaType: string
  follow: (href: string) => void
  host: FileViewHost
}>

/** How one kind of file is previewed. `opening` is said while a previewer that loads late is on its way. */
export type Previewer = Readonly<{ id: string; mediaTypes: readonly string[] }> &
  (
    | Readonly<{ view: ComponentType<PreviewerProps>; opening?: string }>
    /** Drawn as text that can be typed in; one that `mayBeBinary` only when it turns out to be text. */
    | Readonly<{ view: 'text'; mayBeBinary: boolean }>
  )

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
  { id: 'text', mediaTypes: ['text/plain'], view: 'text', mayBeBinary: false },
  { id: 'csv', mediaTypes: ['text/csv'], view: CsvPreview },
  { id: 'json', mediaTypes: ['application/json'], view: JsonPreview },
  {
    id: 'image',
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'],
    view: ImagePreview,
  },
  { id: 'diagram', mediaTypes: [MERMAID], view: DiagramPreview },
  {
    id: 'video',
    mediaTypes: ['video/mp4', 'video/quicktime', 'video/webm'],
    view: VideoPreview,
  },
  { id: 'pdf', mediaTypes: ['application/pdf'], view: PdfPreview },
  {
    id: 'office',
    mediaTypes: [...OFFICE_TYPES],
    view: OfficePreview,
    opening: '正在打开 Office 文件…',
  },
]

const FALLBACK: Previewer = { id: 'fallback', mediaTypes: [], view: 'text', mayBeBinary: true }

const TOLD_BY_NAME = new Set(['image', 'markdown', 'diagram'])
const WORDS = new Set(['markdown', 'diagram'])

export type Chosen = Readonly<{ previewer: Previewer; mediaType: string }>

/** The previewer of a file: the row of its media type, else the row its name tells, else the fallback if small. */
export function previewerOf(mediaType: string, bytes: number, name = ''): Chosen | undefined {
  const row = (type: string) => PREVIEWERS.find(previewer => previewer.mediaTypes.includes(type))
  const stored = row(mediaType)
  if (stored !== undefined && stored.id !== 'text') return { previewer: stored, mediaType }
  const told = kindOf(extensionOf(name))?.mediaType
  const named = told === undefined ? undefined : row(told)
  const allowed = stored === undefined ? TOLD_BY_NAME : WORDS
  if (told !== undefined && named !== undefined && allowed.has(named.id))
    return { previewer: named, mediaType: told }
  if (stored !== undefined) return { previewer: stored, mediaType }
  return bytes <= FALLBACK_LIMIT ? { previewer: FALLBACK, mediaType } : undefined
}
