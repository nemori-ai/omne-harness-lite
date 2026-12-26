import { PreviewTools } from './preview-tools.tsx'
import { useEffect, useMemo, useRef } from 'react'
import { readingCopy } from '../model/preview-document.ts'
import { ExportPdfButton, usePdfExport } from './pdf-export.tsx'
import { decodedText } from './decoded.ts'
import { useChosenReading } from './use-chosen-reading.ts'
import type { WholeViewProps } from './whole-view.ts'
import { mountReadingCopy } from './reading-copy.ts'

/** A text file as its inert reading copy: what Markdown, HTML and plain text have in common. */
export function ReadingDocument({
  bytes,
  file: { name, mediaType },
  follow,
  choose,
  host,
}: WholeViewProps) {
  const article = useRef<HTMLElement>(null)
  const text = useMemo(() => decodedText(bytes), [bytes])
  useChosenReading(article, text, choose)
  const exporting = usePdfExport(host.printDocument)
  const copy = useMemo(() => {
    try {
      return readingCopy(bytes, mediaType)
    } catch {
      return null
    }
  }, [bytes, mediaType])
  useEffect(() => {
    if (copy === null || article.current === null) return undefined
    return mountReadingCopy(article.current, copy, follow)
  }, [copy, follow])
  if (copy === null) return <p role="status">文件无法解码。</p>
  return (
    <>
      {exporting.offered && (
        <PreviewTools>
          <ExportPdfButton
            exporting={exporting}
            onClick={() =>
              void exporting.run(() =>
                article.current === null
                  ? undefined
                  : { html: article.current.innerHTML, displayName: name },
              )
            }
          />
        </PreviewTools>
      )}
      {exporting.receipt}
      <article ref={article} aria-label={name} className="omne-media-document" />
    </>
  )
}
