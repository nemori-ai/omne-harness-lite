import { Button, Prose } from '@omne-harness/ui-kit'
import { useMemo } from 'react'
import type { PrintDocument } from '../../model/preview-document.ts'
import { usePdfExport } from './pdf-export.tsx'

/** Past this many characters the text is drawn plain: colouring it would hold the page. */
export const COLOURED_LIMIT = 200_000

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escaped = (text: string): string => text.replace(/[&<>]/g, char => ESCAPES[char] ?? char)

const LANGUAGE = /^[a-z0-9+#_-]+$/
/** Languages a code block draws as something other than code. */
const DRAWN = new Set(['mermaid'])
const plainLanguage = (language: string): string =>
  LANGUAGE.test(language) && !DRAWN.has(language) ? language : ''

/** A fence longer than any run of backticks in the text, so the text cannot close it. */
function fenced(text: string, language: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${plainLanguage(language)}\n${text}\n${fence}`
}

/** A text as code: coloured by its language and with the tools of a code block; plain when it is very long. */
export function CodeView({
  text,
  language,
  name,
  print,
}: Readonly<{
  text: string
  language: string
  name: string
  print?: PrintDocument | undefined
}>) {
  const exporting = usePdfExport(print)
  const source = useMemo(
    () => (text.length > COLOURED_LIMIT ? null : fenced(text, language)),
    [text, language],
  )
  return (
    <>
      {exporting.offered && (
        <div className="omne-office-toolbar">
          <Button
            variant="ghost"
            disabled={exporting.saving}
            onClick={() =>
              void exporting.run(() => ({
                html: `<pre>${escaped(text)}</pre>`,
                displayName: name,
              }))
            }
          >
            导出 PDF
          </Button>
        </div>
      )}
      {exporting.receipt}
      <article aria-label={name} className="omne-media-markdown">
        {source === null ? (
          <pre className="omne-media-plain">{text}</pre>
        ) : (
          <Prose text={source} unlinked />
        )}
      </article>
    </>
  )
}
