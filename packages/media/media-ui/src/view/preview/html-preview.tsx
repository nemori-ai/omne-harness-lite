import type { PreviewerProps } from './previewers.ts'
import { ReadingDocument } from './reading-document.tsx'

export function HtmlPreview(props: PreviewerProps) {
  return <ReadingDocument {...props} />
}
