import { useMemo } from 'react'
import { CodeView } from './code-view.tsx'
import { decodedText, languageOf } from './decoded.ts'
import type { PreviewerProps } from './previewers.ts'
import { ReadingDocument } from './reading-document.tsx'

/** Plain text: as code when its name says it is code, coloured in that language; else as words to read. */
export function TextPreview(props: PreviewerProps) {
  const language = languageOf(props.name)
  const text = useMemo(
    () => (language === '' ? null : decodedText(props.bytes)),
    [language, props.bytes],
  )
  if (text === null) return <ReadingDocument {...props} />
  return <CodeView text={text} language={language} name={props.name} print={props.print} />
}
