import { languageOf } from '@omne-harness/file-kind'
import { useContext, useMemo } from 'react'
import { CodeView } from './code-view.tsx'
import { decodedText } from './decoded.ts'
import { OriginalKeptContext } from './preview-tools.tsx'
import type { PreviewerProps } from './previewers.ts'

export const KEEP = '，可以用「取回」保存原件。'

export function NoPreview() {
  const keeps = useContext(OriginalKeptContext)
  return <p role="status">{`这种格式不能预览${keeps ? KEEP : '。'}`}</p>
}

/** A file of no known kind: shown as code when its bytes are text, coloured by the extension of its name. */
export function FallbackPreview({ bytes, facts: { name } }: PreviewerProps) {
  const text = useMemo(() => decodedText(bytes), [bytes])
  if (text === null) return <NoPreview />
  return <CodeView text={text} language={languageOf(name)} name={name} />
}
