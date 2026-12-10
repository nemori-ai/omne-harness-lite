import { useMemo } from 'react'
import { jsonLayout } from '../../model/json-layout.ts'
import { CodeView } from './code-view.tsx'
import { decodedText } from './decoded.ts'
import type { PreviewerProps } from './previewers.ts'

/** JSON laid out two spaces deep with its values as written; text that is not JSON is shown as it was written. */
export function JsonPreview({ bytes, name, print }: PreviewerProps) {
  const text = useMemo(() => {
    const decoded = decodedText(bytes)
    return decoded === null ? null : (jsonLayout(decoded) ?? decoded)
  }, [bytes])
  if (text === null) return <p role="status">文件无法解码。</p>
  return <CodeView text={text} language="json" name={name} print={print} />
}
