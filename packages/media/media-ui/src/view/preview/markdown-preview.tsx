import { Button, Prose } from '@omne-harness/ui-kit'
import { useMemo } from 'react'
import { isFileLink, readingCopy } from '../../model/preview-document.ts'
import { usePdfExport } from './pdf-export.tsx'
import type { PreviewerProps } from './previewers.ts'

const WEB = /^https?:\/\//i

function decoded(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

/** What goes to print: the inert reading copy, which carries no control of the drawn page and loads nothing. */
function printCopy(bytes: Uint8Array): string {
  const holder = document.createElement('template')
  holder.content.append(readingCopy(bytes, 'text/markdown'))
  return holder.innerHTML
}

/** A Markdown file drawn as a reply is: headings, code, tables, diagrams and pictures, from the web or embedded. */
export function MarkdownPreview({ bytes, name, openWeb, print }: PreviewerProps) {
  const text = useMemo(() => decoded(bytes), [bytes])
  const exporting = usePdfExport(print)
  const follow = useMemo(
    () =>
      (href: string): boolean => {
        if (WEB.test(href) || isFileLink(href)) openWeb?.(href)
        return true
      },
    [openWeb],
  )
  if (text === null) return <p role="status">文件无法解码。</p>
  return (
    <>
      {exporting.offered && (
        <div className="omne-office-toolbar">
          <Button
            variant="ghost"
            disabled={exporting.saving}
            onClick={() =>
              void exporting.run(() => ({ html: printCopy(bytes), displayName: name }))
            }
          >
            导出 PDF
          </Button>
        </div>
      )}
      {exporting.receipt}
      <article aria-label={name} className="omne-media-markdown">
        <Prose text={text} embeddedImages onLink={follow} />
      </article>
    </>
  )
}
