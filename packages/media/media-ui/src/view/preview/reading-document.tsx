import { PreviewTools } from './preview-tools.tsx'
import { Button } from '@omne-harness/ui-kit'
import { useEffect, useMemo, useRef } from 'react'
import { readingCopy } from '../../model/preview-document.ts'
import { usePdfExport } from './pdf-export.tsx'
import type { PreviewerProps } from './previewers.ts'
import { mountReadingCopy } from './reading-copy.ts'

/** A text file as its inert reading copy: what Markdown, HTML and plain text have in common. */
export function ReadingDocument({ bytes, mediaType, name, openWeb, print }: PreviewerProps) {
  const article = useRef<HTMLElement>(null)
  const exporting = usePdfExport(print)
  const copy = useMemo(() => {
    try {
      return readingCopy(bytes, mediaType)
    } catch {
      return null
    }
  }, [bytes, mediaType])
  useEffect(() => {
    if (copy === null || article.current === null) return undefined
    return mountReadingCopy(article.current, copy, openWeb)
  }, [copy, openWeb])
  if (copy === null) return <p role="status">文件无法解码。</p>
  return (
    <>
      {exporting.offered && (
        <PreviewTools>
          <Button
            variant="ghost"
            disabled={exporting.saving}
            onClick={() =>
              void exporting.run(() =>
                article.current === null
                  ? undefined
                  : { html: article.current.innerHTML, displayName: name },
              )
            }
          >
            导出 PDF
          </Button>
        </PreviewTools>
      )}
      {exporting.receipt}
      <article ref={article} aria-label={name} className="omne-media-document" />
    </>
  )
}
