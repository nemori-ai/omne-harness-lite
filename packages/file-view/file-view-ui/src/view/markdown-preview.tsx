import { PreviewTools } from './preview-tools.tsx'
import { Prose } from '@omne-harness/ui-kit'
import { useMemo, useRef } from 'react'
import { isFileLink, readingCopy } from '../model/preview-document.ts'
import { decodedText } from './decoded.ts'
import { ExportPdfButton, usePdfExport } from './pdf-export.tsx'
import { useChosenReading } from './use-chosen-reading.ts'
import type { WholeViewProps } from './whole-view.ts'

const WEB = /^https?:\/\//i

/** A web address that parses and carries no user name or password. */
function plainWeb(href: string): boolean {
  if (!WEB.test(href)) return false
  try {
    const url = new URL(href)
    return url.username === '' && url.password === ''
  } catch {
    return false
  }
}

/** What goes to print: the inert reading copy, which carries no control of the drawn page and loads nothing. */
function printCopy(bytes: Uint8Array): string {
  const holder = document.createElement('template')
  holder.content.append(readingCopy(bytes, 'text/markdown'))
  return holder.innerHTML
}

/** A Markdown file drawn as a reply is: headings, code, tables, diagrams and pictures, from the web or embedded. */
export function MarkdownPreview({ bytes, file: { name }, follow, choose, host }: WholeViewProps) {
  const text = useMemo(() => decodedText(bytes), [bytes])
  const article = useRef<HTMLElement>(null)
  useChosenReading(article, text, choose)
  const exporting = usePdfExport(host.printDocument)
  const onLink = useMemo(
    () =>
      (href: string): boolean => {
        if (plainWeb(href) || isFileLink(href)) follow(href)
        return true
      },
    [follow],
  )
  if (text === null) return <p role="status">文件无法解码。</p>
  return (
    <>
      {exporting.offered && (
        <PreviewTools>
          <ExportPdfButton
            exporting={exporting}
            onClick={() =>
              void exporting.run(() => ({ html: printCopy(bytes), displayName: name }))
            }
          />
        </PreviewTools>
      )}
      {exporting.receipt}
      <article ref={article} aria-label={name} className="omne-media-markdown">
        <Prose text={text} embeddedImages codeWhole onLink={onLink} />
      </article>
    </>
  )
}
