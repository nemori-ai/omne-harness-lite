import { defaultCodeBlockPolicy, extractCode } from '@ai-markdown/core/components'
import { useAIMarkdownDocument, useAIMarkdownState } from '@ai-markdown/react'
import {
  type MarkdownCodeBlockProps,
  useCodeBlock,
  useCodeHighlight,
} from '@ai-markdown/react/components/code/plain'
import { useMemo, type ComponentProps, type ReactNode } from 'react'

import { DownloadIcon } from '../icons/index.ts'
import { CopyButton } from '../patterns/ai/copy-button.tsx'
import { IconButton } from '../patterns/icon-button.tsx'
import { ProseDiagram } from './diagram.tsx'
import { SHIKI_ADAPTER } from './highlight.ts'
import { useDarkTheme } from './markdown-diagrams.ts'
import { codeFileName, saveFile } from './save-file.ts'
import { useWords } from './words.ts'

export type HastElement = NonNullable<MarkdownCodeBlockProps['node']>

export type ProseCodeBlockProps = ComponentProps<'pre'> & {
  readonly node?: HastElement | undefined
}

const ITALIC = 1
const BOLD = 2
const UNDERLINE = 4

export function ProseCodeBlock({ node, children, ...props }: ProseCodeBlockProps) {
  const words = useWords()
  const dark = useDarkTheme()
  const { streaming } = useAIMarkdownState()
  const { documentId } = useAIMarkdownDocument()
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

  if (parsed === null) return <pre {...props}>{children}</pre>
  if (diagram)
    return (
      <ProseDiagram
        code={code}
        streaming={streaming}
        dark={dark}
        resetKey={`${identity}:${block.generation}`}
      />
    )
  const named = language !== '' && language !== 'text'
  return (
    <figure className="omne-code" data-language={named ? language : 'text'}>
      <figcaption className="omne-code-header">
        <span>{named ? language : ''}</span>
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
      </div>
      <div className="omne-code-body">
        <pre {...props}>
          <code
            className={named ? `language-${language}` : undefined}
            data-highlight={highlight.status}
          >
            {drawn}
          </code>
        </pre>
      </div>
    </figure>
  )
}
