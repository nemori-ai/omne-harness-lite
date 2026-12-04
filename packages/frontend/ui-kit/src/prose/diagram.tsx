import { DiagramViewport, useDiagram } from '@ai-markdown/react/components/diagram'

import { Button } from '../controls/button.tsx'
import { DownloadIcon } from '../icons/index.ts'
import { CopyButton } from '../patterns/ai/copy-button.tsx'
import { IconButton } from '../patterns/icon-button.tsx'
import { MERMAID_LOADER } from './markdown-diagrams.ts'
import { saveFile } from './save-file.ts'
import { useWords } from './words.ts'

export interface ProseDiagramProps {
  readonly code: string
  readonly streaming: boolean
  readonly dark: boolean
  readonly resetKey: string
}

export function ProseDiagram({ code, streaming, dark, resetKey }: ProseDiagramProps) {
  const words = useWords()
  const { state, retry } = useDiagram({
    code,
    colorScheme: dark ? 'dark' : 'light',
    streaming,
    active: true,
    resetKey,
    load: MERMAID_LOADER,
  })
  const { view } = state
  const source = (
    <pre>
      <code>{code}</code>
    </pre>
  )
  return (
    <figure className="omne-code" data-language="mermaid">
      <figcaption className="omne-code-header">
        <span>mermaid</span>
      </figcaption>
      <div className="omne-code-actions">
        {view.kind === 'diagram' ? (
          <IconButton
            label={words.downloadDiagram}
            onClick={() => saveFile(view.svg, 'diagram.svg', 'image/svg+xml')}
          >
            <DownloadIcon aria-hidden="true" />
          </IconButton>
        ) : null}
        <CopyButton
          value={code}
          label={words.copyCode}
          copiedLabel={words.copied}
          failedLabel={words.copyFailed}
        />
      </div>
      <div className="omne-code-body">
        {view.kind === 'diagram' ? (
          <DiagramViewport
            view={view}
            className="omne-diagram-view"
            role="img"
            aria-label={words.mermaidAriaLabel}
          />
        ) : state.loadFailed ? (
          <>
            <p className="omne-diagram-note">
              {words.diagramLoadFailed}
              <Button variant="link" size="compact" onClick={retry}>
                {words.diagramRetry}
              </Button>
            </p>
            {source}
          </>
        ) : view.kind === 'error' ? (
          <>
            <p className="omne-diagram-note">
              {view.reason === 'tooLarge'
                ? words.diagramTooLarge(view.length, view.limit)
                : words.errorMermaid}
            </p>
            {source}
          </>
        ) : (
          source
        )}
      </div>
    </figure>
  )
}
