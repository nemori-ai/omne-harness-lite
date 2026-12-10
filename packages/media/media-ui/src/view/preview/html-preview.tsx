import { PreviewTools } from './preview-tools.tsx'
import { IconButton, ReadingIcon, RetryIcon } from '@omne-harness/ui-kit'
import { Fragment, useMemo, useState } from 'react'
import { decodedText } from './decoded.ts'
import type { PreviewerProps } from './previewers.ts'
import { ReadingDocument } from './reading-document.tsx'

/** A document is run only when it is no larger than this: what the host takes in one piece. */
export const RUN_LIMIT = 8 * 1024 * 1024

/** An HTML file: run as written where the host can, apart from the app; or read as its inert copy.
 * One the agent delivered opens running; one a person gave opens as the copy. */
export function HtmlPreview(props: PreviewerProps) {
  const { bytes, name, identity, delivered, runDocument } = props
  const html = useMemo(() => (bytes.byteLength > RUN_LIMIT ? null : decodedText(bytes)), [bytes])
  const [reading, setReading] = useState(!delivered)
  const [runs, setRuns] = useState(0)
  if (runDocument === undefined || html === null) return <ReadingDocument {...props} />
  return (
    <div className="omne-media-html">
      <PreviewTools end="actions">
        <IconButton
          label="阅读模式"
          size="icon-compact"
          aria-pressed={reading}
          onClick={() => setReading(!reading)}
        >
          <ReadingIcon aria-hidden="true" />
        </IconButton>
        <IconButton
          label="刷新"
          size="icon-compact"
          disabled={reading}
          onClick={() => setRuns(runs + 1)}
        >
          <RetryIcon aria-hidden="true" />
        </IconButton>
      </PreviewTools>
      {reading ? (
        <ReadingDocument {...props} />
      ) : (
        <Fragment key={runs}>{runDocument({ html, name, scope: identity })}</Fragment>
      )}
    </div>
  )
}
