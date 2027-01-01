import { PLAIN_TEXT } from '@omne-harness/file-kind'
import { LoadingState } from '@omne-harness/ui-kit'
import { lazy, Suspense, type ComponentType } from 'react'
import { offerOnly, type PlacedViews } from '../model/view-offer.ts'
import type { FileView, FileViewGiven } from '../view-point.ts'
import { CsvPreview } from './csv-preview.tsx'
import { DiagramPreview } from './diagram-preview.tsx'
import { DraftedText } from './drafted-text.tsx'
import { HtmlPreview } from './html-preview.tsx'
import { ImagePreview } from './image-preview.tsx'
import { JsonPreview } from './json-preview.tsx'
import { MarkdownPreview } from './markdown-preview.tsx'
import { PdfPreview } from './pdf-preview.tsx'
import { PlayedFile } from './played-file.tsx'
import type { WholeViewProps } from './whole-view.ts'

const OfficePreview = lazy(async () => ({
  default: (await import('./office-preview.tsx')).OfficePreview,
}))

const OfficeView = (given: WholeViewProps) => (
  <Suspense fallback={<LoadingState label="正在打开 Office 文件…" />}>
    <OfficePreview {...given} />
  </Suspense>
)

const whole = (id: string, title: string, View: ComponentType<WholeViewProps>): FileView => ({
  id,
  title,
  render: ({ subject: { bytes, ...given } }) =>
    bytes === null ? null : <View {...given} bytes={bytes} />,
})

const played = (kind: 'audio' | 'video', title: string): FileView => ({
  id: kind,
  title,
  reads: 'parts',
  render: ({ subject }) => <PlayedFile kind={kind} given={subject} />,
})

export const TEXT: FileView = {
  id: 'text',
  title: '文字与代码',
  edits: true,
  compares: true,
  render: ({ subject }: Readonly<{ subject: FileViewGiven }>) => <DraftedText {...subject} />,
}

const words = (list: string): readonly string[] => list.split(' ')

const OFFICE = 'type:application/vnd.openxmlformats-officedocument'
const LAID_OUT = {
  markdown: words('.md .markdown type:text/markdown'),
  html: words('.html .htm type:text/html'),
  diagram: words('.mermaid .mmd type:text/vnd.mermaid'),
  json: words('.json type:application/json'),
  csv: words('.csv type:text/csv'),
}

/** The ways the application brings to draw a file. What is laid out from text is text to be picked, too. */
export const OFFICIAL_VIEWS: readonly PlacedViews[] = [
  { keys: LAID_OUT.markdown, view: whole('markdown', 'Markdown', MarkdownPreview) },
  { keys: LAID_OUT.html, view: whole('html', '网页', HtmlPreview) },
  { keys: LAID_OUT.diagram, view: whole('diagram', '图表', DiagramPreview) },
  { keys: LAID_OUT.json, view: whole('json', 'JSON', JsonPreview) },
  { keys: LAID_OUT.csv, view: whole('csv', '表格', CsvPreview) },
  { keys: [...Object.values(LAID_OUT).flat(), '.svg'], view: { ...TEXT, spare: true } },
  {
    keys: [
      ...PLAIN_TEXT.endings.map(ending => `.${ending}`),
      ...PLAIN_TEXT.names.map(name => `name:${name}`),
      'type:text/*',
    ],
    view: TEXT,
  },
  {
    keys: words(
      '.png .jpg .jpeg .webp .gif .svg type:image/png type:image/jpeg type:image/webp type:image/gif type:image/svg+xml',
    ),
    view: { ...whole('image', '图片', ImagePreview), compares: true },
  },
  {
    keys: words('.wav .mp3 .m4a .aac .ogg .oga .opus .flac type:audio/*'),
    view: played('audio', '音频'),
  },
  { keys: words('.mp4 .m4v .mov .webm type:video/*'), view: played('video', '视频') },
  { keys: words('.pdf type:application/pdf'), view: whole('pdf', 'PDF', PdfPreview) },
  {
    keys: words(
      `.docx .docm ${OFFICE}.wordprocessingml.document type:application/vnd.ms-word.document.macroenabled.12`,
    ),
    view: whole('word', 'Word', OfficeView),
  },
  {
    keys: words(
      `.xlsx .xlsm ${OFFICE}.spreadsheetml.sheet type:application/vnd.ms-excel.sheet.macroenabled.12`,
    ),
    view: whole('excel', 'Excel', OfficeView),
  },
  {
    keys: words(
      `.pptx .pptm ${OFFICE}.presentationml.presentation type:application/vnd.ms-powerpoint.presentation.macroenabled.12`,
    ),
    view: whole('powerpoint', 'PowerPoint', OfficeView),
  },
]

export const officialOffer = offerOnly(OFFICIAL_VIEWS)
