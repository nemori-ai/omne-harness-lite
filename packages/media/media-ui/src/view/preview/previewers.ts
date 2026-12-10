import { lazy, type ComponentType } from 'react'
import { OFFICE_TYPES } from '../../model/office-preview.ts'
import type { PrintDocument } from '../../model/preview-document.ts'
import { HtmlPreview } from './html-preview.tsx'
import { MarkdownPreview } from './markdown-preview.tsx'
import { PdfPreview } from './pdf-preview.tsx'
import type { PdfData } from './pdf-pages.tsx'
import { TextPreview } from './text-preview.tsx'

/** What every previewer is given: the verified bytes of the chosen version, and what the host offers. */
export type PreviewerProps = Readonly<{
  bytes: Uint8Array
  mediaType: string
  name: string
  openWeb?: ((url: string) => void) | undefined
  print?: PrintDocument | undefined
  pdfData?: PdfData | undefined
}>

/** How one kind of file is previewed. `opening` is said while a previewer that loads late is on its way. */
export type Previewer = Readonly<{
  id: string
  mediaTypes: readonly string[]
  view: ComponentType<PreviewerProps>
  opening?: string
}>

const OfficePreview = lazy(async () => ({
  default: (await import('./office-preview.tsx')).OfficePreview,
}))

/** Every kind of file that has a preview, one row each; a new kind is a new row and a new file. */
export const PREVIEWERS: readonly Previewer[] = [
  { id: 'markdown', mediaTypes: ['text/markdown'], view: MarkdownPreview },
  { id: 'html', mediaTypes: ['text/html'], view: HtmlPreview },
  { id: 'text', mediaTypes: ['text/plain', 'text/csv', 'application/json'], view: TextPreview },
  { id: 'pdf', mediaTypes: ['application/pdf'], view: PdfPreview },
  {
    id: 'office',
    mediaTypes: [...OFFICE_TYPES],
    view: OfficePreview,
    opening: '正在打开 Office 文件…',
  },
]

/** The previewer of a media type: the first row that names it. */
export const previewerOf = (mediaType: string): Previewer | undefined =>
  PREVIEWERS.find(previewer => previewer.mediaTypes.includes(mediaType))
