import { PdfPages } from './pdf-pages.tsx'
import type { WholeViewProps } from './whole-view.ts'

export function PdfPreview({ bytes, host }: WholeViewProps) {
  return <PdfPages bytes={bytes} data={host.pdfData} />
}
