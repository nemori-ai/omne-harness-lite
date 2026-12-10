import { Diagram } from '@omne-harness/ui-kit'
import { useContext, useEffect, useMemo, type ReactNode } from 'react'
import { decodedText } from './decoded.ts'
import { PreviewOwnsSaveContext, PreviewTools } from './preview-tools.tsx'
import type { PreviewerProps } from './previewers.ts'

function Tools({ saves, children }: { readonly saves: boolean; readonly children: ReactNode }) {
  const owns = useContext(PreviewOwnsSaveContext)
  useEffect(() => {
    owns(saves)
    return () => owns(false)
  }, [owns, saves])
  return <PreviewTools>{children}</PreviewTools>
}

/** A mermaid file drawn as what it describes. Once drawn, its own save, copy and full window stand where the
 * file's «取回» does; until then, and when it cannot be drawn, «取回» stays. */
export function DiagramPreview({ bytes }: PreviewerProps) {
  const text = useMemo(() => decodedText(bytes), [bytes])
  if (text === null) return <p role="status">文件无法解码。</p>
  return (
    <div className="omne-media-diagram">
      <Diagram code={text} tools={(buttons, saves) => <Tools saves={saves}>{buttons}</Tools>} />
    </div>
  )
}
