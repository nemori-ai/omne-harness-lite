import { Segmented } from '@omne-harness/ui-kit'
import { useMemo, useState } from 'react'
import { decodedText } from './decoded.ts'
import type { PreviewerProps } from './previewers.ts'
import { ReadingDocument } from './reading-document.tsx'

/** A document is run only when it is no larger than this: what the host takes in one piece. */
export const RUN_LIMIT = 8 * 1024 * 1024

type View = 'run' | 'read'
const VIEWS = [
  { value: 'run', label: '运行' },
  { value: 'read', label: '阅读' },
] as const

/** An HTML file: run as written where the host can, apart from the app; or read as its inert copy.
 * One the agent delivered opens running; one a person gave opens as the copy. */
export function HtmlPreview(props: PreviewerProps) {
  const { bytes, name, identity, delivered, runDocument } = props
  const html = useMemo(() => (bytes.byteLength > RUN_LIMIT ? null : decodedText(bytes)), [bytes])
  const [chosen, setChosen] = useState<View>(delivered ? 'run' : 'read')
  if (runDocument === undefined || html === null) return <ReadingDocument {...props} />
  return (
    <div className="omne-media-html">
      <div className="omne-office-toolbar">
        <Segmented
          label="网页的看法"
          value={chosen}
          onValueChange={value => setChosen(value === 'run' ? 'run' : 'read')}
          options={VIEWS}
        />
      </div>
      {chosen === 'run' ? (
        runDocument({ html, name, scope: identity })
      ) : (
        <ReadingDocument {...props} />
      )}
    </div>
  )
}
