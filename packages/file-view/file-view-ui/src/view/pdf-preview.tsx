import { PdfPages } from './pdf-pages.tsx'
import type { PreviewerProps } from './previewers.ts'

export function PdfPreview({ bytes, host }: PreviewerProps) {
  return <PdfPages bytes={bytes} data={host.pdfData} />
}
