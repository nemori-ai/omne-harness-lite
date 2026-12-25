import { languageOf } from '@omne-harness/file-kind'
import { useMemo } from 'react'
import { CodeView } from './code-view.tsx'
import { decodedText } from './decoded.ts'
import type { PreviewerProps } from './previewers.ts'

/** Plain text in the code reader: coloured when its name says it is code, plain when it is words. */
export function TextPreview({ bytes, facts: { name } }: PreviewerProps) {
  const text = useMemo(() => decodedText(bytes), [bytes])
  if (text === null) return <p role="status">文件无法解码。</p>
  return <CodeView text={text} language={languageOf(name)} name={name} />
}
