import { useCallback, useMemo } from 'react'
import { linesOfReading } from '../model/lines-of-reading.ts'
import { jsonLayout } from '../model/json-layout.ts'
import type { Chosen } from '../view-point.ts'
import { CodeView } from './code-view.tsx'
import { decodedText } from './decoded.ts'
import type { WholeViewProps } from './whole-view.ts'

/** JSON laid out two spaces deep with its values as written; text that is not JSON is shown as it was written. */
export function JsonPreview({ bytes, file: { name }, choose }: WholeViewProps) {
  const written = useMemo(() => decodedText(bytes), [bytes])
  const text = useMemo(
    () => (written === null ? null : (jsonLayout(written) ?? written)),
    [written],
  )
  const chosen = useCallback(
    (laid: Chosen | null): void => {
      const lines = laid === null ? null : linesOfReading(written ?? '', laid.text)
      choose(laid === null ? null : { text: laid.text, ...(lines === null ? {} : { lines }) })
    },
    [choose, written],
  )
  if (text === null) return <p role="status">文件无法解码。</p>
  return <CodeView text={text} language="json" name={name} choose={chosen} />
}
