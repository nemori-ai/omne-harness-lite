import type { PreviewerProps } from './previewers.ts'
import { ReadingDocument } from './reading-document.tsx'

export function TextPreview(props: PreviewerProps) {
  return <ReadingDocument {...props} />
}
