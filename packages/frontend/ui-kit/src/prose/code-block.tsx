import { defaultCodeBlockPolicy, extractCode } from '@ai-markdown/core/components'
import { useAIMarkdownDocument, useAIMarkdownState } from '@ai-markdown/react'
import {
  type MarkdownCodeBlockProps,
  useCodeBlock,
  useCodeHighlight,
} from '@ai-markdown/react/components/code/plain'
import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'

import { DownloadIcon } from '../icons/index.ts'
import { DisclosureIcon } from '../icons/kit-only.ts'
import { CopyButton } from '../patterns/ai/copy-button.tsx'
import { Button } from '../controls/button.tsx'
import { useCapped } from '../patterns/code-surface.tsx'
import { IconButton } from '../patterns/icon-button.tsx'
import { ProseDiagram } from './diagram.tsx'
import { SHIKI_ADAPTER } from './highlight.ts'
import { useDarkTheme } from './markdown-diagrams.ts'
import { codeFileName, saveFile } from './save-file.ts'
import { stillWriting, useStream } from './stream.ts'
import { useWords } from './words.ts'

export type HastElement = NonNullable<MarkdownCodeBlockProps['node']>

export type ProseCodeBlockProps = ComponentProps<'pre'> & {
  readonly node?: HastElement | undefined
}

const ITALIC = 1
const BOLD = 2
const UNDERLINE = 4

function useWide(node: React.RefObject<HTMLElement | null>, text: string): boolean {
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const element = node.current
    if (element === null) return
    const measure = (): void => setWide(element.scrollWidth > element.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [node, text])
  return wide
}

export function ProseCodeBlock({ node, children, ...props }: ProseCodeBlockProps) {
  const words = useWords()
  const dark = useDarkTheme()
  const { streaming } = useAIMarkdownState()
  const { documentId } = useAIMarkdownDocument()
  const writing = stillWriting(useStream(), node?.position?.end.offset)
  const region = useId()
  const pre = useRef<HTMLPreElement>(null)
  const [whole, setWhole] = useState(false)
  const parsed = extractCode(node)
  const code = parsed?.code ?? ''
  const language = parsed?.language ?? ''
  const diagram = language === 'mermaid'
  const identity = `${documentId}:${node?.position?.start.offset ?? ''}:${language}`
  const block = useCodeBlock({
    code,
    language,
    identity,
    streaming,
    autoDetect: false,
    formatJson: false,
    expandNestedJson: false,
    highlightIntervalMs: defaultCodeBlockPolicy.highlightIntervalMs,
  })
  const highlight = useCodeHighlight({
    adapter: SHIKI_ADAPTER,
    streaming,
    code: block.text,
    language: block.language,
    colorScheme: dark ? 'dark' : 'light',
    generation: block.generation,
    active: parsed !== null && !diagram,
  })
  const drawn = useMemo((): ReactNode => {
    const result = highlight.result
    if (result === undefined || 'html' in result) return block.text
    return result.tokens.map((token, at) => {
      const style = token.fontStyle ?? 0
      return (
        <span
          key={at}
          style={{
            color: token.color,
            backgroundColor: token.backgroundColor,
            fontStyle: style & ITALIC ? 'italic' : undefined,
            fontWeight: style & BOLD ? 'bold' : undefined,
            textDecoration: style & UNDERLINE ? 'underline' : undefined,
          }}
        >
          {token.text}
        </span>
      )
    })
  }, [highlight.result, block.text])
  const capped = useCapped(pre, block.text)
  const wide = useWide(pre, block.text)
  const folds = (capped || whole) && !writing

  if (parsed === null) return <pre {...props}>{children}</pre>
  if (diagram)
    return (
      <ProseDiagram
        code={code}
        streaming={streaming}
        writing={writing}
        dark={dark}
        resetKey={`${identity}:${block.generation}`}
      />
    )
  const named = language !== '' && language !== 'text'
  return (
    <figure className="omne-code" data-language={named ? language : 'text'}>
      <figcaption className="omne-code-header">
        <span>{named ? language : ''}</span>
        {writing ? <span className="omne-code-status">{words.codeWriting}</span> : null}
      </figcaption>
      <div className="omne-code-actions">
        <IconButton
          label={words.downloadFile}
          onClick={() => saveFile(code, codeFileName(language), 'text/plain')}
        >
          <DownloadIcon aria-hidden="true" />
        </IconButton>
        <CopyButton
          value={code}
          label={words.copyCode}
          copiedLabel={words.copied}
          failedLabel={words.copyFailed}
        />
        {folds ? (
          <IconButton
            label={whole ? words.showLess : words.showAll}
            aria-expanded={whole}
            aria-controls={region}
            onClick={() => setWhole(!whole)}
          >
            <DisclosureIcon aria-hidden="true" className={whole ? '-rotate-90' : 'rotate-90'} />
          </IconButton>
        ) : null}
      </div>
      <div className="omne-code-body">
        <pre
          {...props}
          ref={pre}
          id={region}
          data-capped={capped && !whole && !writing ? 'true' : undefined}
          data-tail={capped && writing ? 'true' : undefined}
          data-whole={whole ? 'true' : undefined}
          data-wide={wide ? 'true' : undefined}
        >
          <code
            className={named ? `language-${language}` : undefined}
            data-highlight={highlight.status}
          >
            {drawn}
          </code>
        </pre>
        {folds && !whole ? (
          <Button
            variant="link"
            size="compact"
            className="omne-code-expand"
            aria-expanded={false}
            aria-controls={region}
            onClick={() => setWhole(true)}
          >
            {words.showAll}
          </Button>
        ) : null}
      </div>
    </figure>
  )
}
