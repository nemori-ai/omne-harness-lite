import { DiagramViewport, useDiagram } from '@ai-markdown/react/components/diagram'
import { useMemo, useRef, useState, type ReactNode } from 'react'

import { Button } from '../controls/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../controls/dropdown-menu.tsx'
import { DownloadIcon } from '../icons/index.ts'
import { EnlargeIcon, FitIcon, FullscreenIcon, ReduceIcon } from '../icons/kit-only.ts'
import { CopyButton } from '../patterns/ai/copy-button.tsx'
import { IconButton } from '../patterns/icon-button.tsx'
import { ProseFullscreen } from './fullscreen.tsx'
import { drawnWithin, MERMAID_LOADER, useDarkTheme } from './markdown-diagrams.ts'
import { PaperSurface } from '../paper/paper-surface.tsx'
import { naturalSize, useDiagramPaper, type DiagramPaper, type Size } from './diagram-paper.ts'
import { saveBlob, saveFile } from './save-file.ts'
import { useWords } from './words.ts'
import { WritingMark } from './writing-mark.tsx'

export interface ProseDiagramProps {
  readonly code: string
  readonly streaming: boolean
  readonly writing: boolean
  readonly dark: boolean
  readonly resetKey: string
}

type View = Extract<ReturnType<typeof useDiagram>['state']['view'], { kind: 'diagram' }>

const PNG_SCALE = 2

export function sizedSvg(svg: string, natural: Size): string {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  parsed.setAttribute('width', String(natural.width))
  parsed.setAttribute('height', String(natural.height))
  parsed.style.removeProperty('max-width')
  return new XMLSerializer().serializeToString(parsed)
}

export async function svgToPng(
  svg: string,
  natural: Size,
  background: string,
  scale = PNG_SCALE,
): Promise<Blob> {
  const bytes = new TextEncoder().encode(sizedSvg(svg, natural))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const image = new Image()
  image.src = `data:image/svg+xml;base64,${btoa(binary)}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(natural.width * scale)
  canvas.height = Math.ceil(natural.height * scale)
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('no 2d context')
  context.fillStyle = background
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob === null ? reject(new Error('no png')) : resolve(blob)),
      'image/png',
    )
  })
}

const pageColor = (): string => getComputedStyle(document.body).backgroundColor

function ZoomControls({ pan }: { readonly pan: DiagramPaper }) {
  const words = useWords()
  return (
    <>
      <IconButton label={words.zoomIn} disabled={!pan.canZoomIn} onClick={pan.zoomIn}>
        <EnlargeIcon aria-hidden="true" />
      </IconButton>
      <IconButton label={words.zoomOut} disabled={!pan.canZoomOut} onClick={pan.zoomOut}>
        <ReduceIcon aria-hidden="true" />
      </IconButton>
      <IconButton label={words.fitDiagram} onClick={pan.reset}>
        <FitIcon aria-hidden="true" />
      </IconButton>
    </>
  )
}

const PAGE_LIMITS = { minWidth: 1, minHeight: 1, maxWidth: 1, maxHeight: 1 }

function DiagramStage({ view, pan }: { readonly view: View; readonly pan: DiagramPaper }) {
  const words = useWords()
  return (
    <div ref={pan.ref} className="omne-diagram-stage" style={pan.boxStyle}>
      <PaperSurface
        className="omne-diagram-paper"
        sheet={pan.sheet}
        view={pan.view}
        onViewChange={pan.onViewChange}
        zoomLimits={pan.limits}
        limits={PAGE_LIMITS}
        magnet={false}
        label={words.mermaidAriaLabel}
        roleDescription={words.mermaidAriaLabel}
        wheel="zoom"
      >
        <DiagramViewport
          view={view}
          className="omne-diagram-view"
          role="img"
          aria-label={words.mermaidAriaLabel}
        />
      </PaperSurface>
    </div>
  )
}

function DiagramDownloads({
  code,
  view,
  natural,
  size,
}: {
  readonly code: string
  readonly view: View
  readonly natural: Size | null
  readonly size?: 'icon-compact'
}) {
  const words = useWords()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label={words.downloadDiagram} {...(size === undefined ? {} : { size })}>
          <DownloadIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => saveFile(view.svg, 'diagram.svg', 'image/svg+xml')}>
          {words.downloadDiagramAsSvg}
        </DropdownMenuItem>
        {natural === null ? null : (
          <DropdownMenuItem
            onSelect={() =>
              void svgToPng(view.svg, natural, pageColor()).then(blob =>
                saveBlob(blob, 'diagram.png'),
              )
            }
          >
            {words.downloadDiagramAsPng}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => saveFile(code, 'diagram.mmd', 'text/plain')}>
          {words.downloadDiagramAsMermaid}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function roomToDraw(place: HTMLElement | null): HTMLElement | null {
  if (place === null) return null
  place.style.removeProperty('width')
  place.dataset['probe'] = 'true'
  const room = place.offsetWidth
  delete place.dataset['probe']
  if (room > 0) place.style.width = `${room}px`
  return place
}

export function ProseDiagram({ code, streaming, writing, dark, resetKey }: ProseDiagramProps) {
  const words = useWords()
  const [whole, setWhole] = useState(false)
  const measure = useRef<HTMLDivElement | null>(null)
  const load = useMemo(() => drawnWithin(MERMAID_LOADER, () => roomToDraw(measure.current)), [])
  const { state, retry } = useDiagram({
    code,
    colorScheme: dark ? 'dark' : 'light',
    streaming,
    active: true,
    resetKey,
    load,
  })
  const { view } = state
  const drawn = view.kind === 'diagram' ? view : null
  const natural = useMemo(() => (drawn === null ? null : naturalSize(drawn.svg)), [drawn])
  const inline = useDiagramPaper(natural, false)
  const large = useDiagramPaper(natural, true)
  const copy = (
    <CopyButton
      value={code}
      label={words.copyCode}
      copiedLabel={words.copied}
      failedLabel={words.copyFailed}
    />
  )
  const source = (
    <pre>
      <code>{code}</code>
    </pre>
  )
  return (
    <figure className="omne-code" data-language="mermaid">
      <figcaption className="omne-code-header">
        {writing ? <WritingMark /> : null}
        <span>mermaid</span>
      </figcaption>
      <div className="omne-code-actions">
        {drawn === null ? null : <DiagramDownloads code={code} view={drawn} natural={natural} />}
        {copy}
        {drawn === null ? null : (
          <IconButton label={words.fullscreen} onClick={() => setWhole(true)}>
            <FullscreenIcon aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <div className="omne-code-body">
        <div ref={measure} className="omne-diagram-measure" aria-hidden="true" />
        {drawn !== null ? (
          <div className="omne-diagram">
            <DiagramStage view={drawn} pan={inline} />
            <div className="omne-diagram-zoom">
              <ZoomControls pan={inline} />
            </div>
          </div>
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
      {drawn === null ? null : (
        <ProseFullscreen
          open={whole}
          onOpenChange={setWhole}
          title={words.mermaidAriaLabel}
          actions={
            <>
              <DiagramDownloads code={code} view={drawn} natural={natural} />
              {copy}
            </>
          }
        >
          <div className="omne-diagram" data-fill="true">
            <DiagramStage view={drawn} pan={large} />
            <div className="omne-diagram-zoom">
              <ZoomControls pan={large} />
            </div>
          </div>
        </ProseFullscreen>
      )}
    </figure>
  )
}

export function Diagram({
  code,
  tools,
}: {
  readonly code: string
  readonly tools: (buttons: ReactNode, saves: boolean) => ReactNode
}): React.JSX.Element {
  const words = useWords()
  const dark = useDarkTheme()
  const [whole, setWhole] = useState(false)
  const measure = useRef<HTMLDivElement | null>(null)
  const load = useMemo(() => drawnWithin(MERMAID_LOADER, () => roomToDraw(measure.current)), [])
  const { state, retry } = useDiagram({
    code,
    colorScheme: dark ? 'dark' : 'light',
    streaming: false,
    active: true,
    resetKey: code,
    load,
  })
  const { view } = state
  const drawn = view.kind === 'diagram' ? view : null
  const natural = useMemo(() => (drawn === null ? null : naturalSize(drawn.svg)), [drawn])
  const here = useDiagramPaper(natural, true)
  const large = useDiagramPaper(natural, true)
  const copy = (compact: boolean): ReactNode => (
    <CopyButton
      value={code}
      label={words.copyCode}
      copiedLabel={words.copied}
      failedLabel={words.copyFailed}
      {...(compact ? { size: 'icon-compact' as const } : {})}
    />
  )
  const source = (
    <pre>
      <code>{code}</code>
    </pre>
  )
  return (
    <>
      {tools(
        <>
          {drawn === null ? null : (
            <DiagramDownloads code={code} view={drawn} natural={natural} size="icon-compact" />
          )}
          {copy(true)}
          {drawn === null ? null : (
            <IconButton label={words.fullscreen} size="icon-compact" onClick={() => setWhole(true)}>
              <FullscreenIcon aria-hidden="true" />
            </IconButton>
          )}
        </>,
        drawn !== null,
      )}
      <div className="omne-prose omne-diagram-file">
        <div ref={measure} className="omne-diagram-measure" aria-hidden="true" />
        {drawn !== null ? (
          <div className="omne-diagram" data-fill="true">
            <DiagramStage view={drawn} pan={here} />
            <div className="omne-diagram-zoom">
              <ZoomControls pan={here} />
            </div>
          </div>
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
      {drawn === null ? null : (
        <ProseFullscreen
          open={whole}
          onOpenChange={setWhole}
          title={words.mermaidAriaLabel}
          actions={
            <>
              <DiagramDownloads code={code} view={drawn} natural={natural} />
              {copy(false)}
            </>
          }
        >
          <div className="omne-diagram" data-fill="true">
            <DiagramStage view={drawn} pan={large} />
            <div className="omne-diagram-zoom">
              <ZoomControls pan={large} />
            </div>
          </div>
        </ProseFullscreen>
      )}
    </>
  )
}
