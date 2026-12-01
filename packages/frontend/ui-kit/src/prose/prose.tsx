import { createContext, isValidElement, useContext, useMemo, type ReactNode } from 'react'
import {
  CodeBlock,
  CodeBlockDownloadButton,
  type Components,
  defaultComponents,
  Streamdown,
  type StreamdownTranslations,
  useIsCodeFenceIncomplete,
} from 'streamdown'

import { CopyButton } from '../patterns/ai/copy-button.tsx'
import { MARKDOWN_PLUGINS } from './code-highlight.ts'
import { useDiagramOptions } from './markdown-diagrams.ts'
import { PROSE_COPY_FAILED, PROSE_TRANSLATIONS } from './translations.ts'

const EXTERNAL_REL = 'noreferrer noopener'

const LinkContext = createContext<Pick<ProseProps, 'onLink' | 'unlinked'>>({})
const WordsContext = createContext<StreamdownTranslations>(PROSE_TRANSLATIONS)
const LANGUAGE = /language-([^\s]+)/u
const DefaultCode = defaultComponents.code

function codeOf(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (isValidElement<{ children?: unknown }>(children)) {
    const inner = children.props.children
    if (typeof inner === 'string') return inner
  }
  return ''
}

const PROSE_COMPONENTS: Components = {
  code: function ProseCode(props) {
    const words = useContext(WordsContext)
    const incomplete = useIsCodeFenceIncomplete()
    const { node: _node, className, children, ...rest } = props
    const language = className?.match(LANGUAGE)?.[1] ?? ''
    if (!('data-block' in rest) || language === 'mermaid') return <DefaultCode {...props} />
    const { 'data-block': _block, ...attributes } = rest as typeof rest & { 'data-block'?: unknown }
    const code = codeOf(children)
    return (
      <CodeBlock
        {...attributes}
        className={className}
        code={code}
        language={language}
        isIncomplete={incomplete}
        lineNumbers={false}
      >
        <CodeBlockDownloadButton code={code} language={language} />
        <CopyButton
          value={code}
          label={words.copyCode}
          copiedLabel={words.copied}
          failedLabel={PROSE_COPY_FAILED}
        />
      </CodeBlock>
    )
  },
  a: function ProseLink({ children, href }) {
    const { onLink, unlinked } = useContext(LinkContext)
    if (unlinked) return <span>{children as ReactNode}</span>
    const destination = typeof href === 'string' ? href : undefined
    return (
      <a
        href={destination}
        target="_blank"
        rel={EXTERNAL_REL}
        onClick={event => {
          if (destination !== undefined && onLink?.(destination)) event.preventDefault()
        }}
      >
        {children as ReactNode}
      </a>
    )
  },
}

const DIAGRAM_FENCE = /(?:```|~~~)mermaid\b/
const BLOCK_SHAPE = /^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+\.\s|```|~~~|>|\|)/m
const INLINE_SHAPE = /(?:\$\$|\*\*|__|`[^`]+`|\[[^\]]+\]\([^)]+\))/

function isMarkdownShaped(text: string): boolean {
  return BLOCK_SHAPE.test(text) || INLINE_SHAPE.test(text)
}

export interface ProseProps {
  readonly text: string
  readonly isAnimating?: boolean
  readonly ownWords?: boolean
  readonly unlinked?: boolean
  readonly translations?: StreamdownTranslations
  readonly onLink?: (href: string) => boolean
}

export function Prose({
  text,
  isAnimating = false,
  ownWords = false,
  unlinked = false,
  translations = PROSE_TRANSLATIONS,
  onLink,
}: ProseProps): React.JSX.Element {
  const linkOptions = useMemo(() => ({ unlinked, ...(onLink && { onLink }) }), [unlinked, onLink])
  const hasDiagrams = DIAGRAM_FENCE.test(text)
  const diagrams = useDiagramOptions(hasDiagrams)
  if (ownWords && !isMarkdownShaped(text)) {
    return <span className="whitespace-pre-wrap">{text}</span>
  }
  return (
    <LinkContext.Provider value={linkOptions}>
      <WordsContext.Provider value={translations}>
        <Streamdown
          key={hasDiagrams ? diagrams.config?.theme : 'prose'}
          className="omne-prose"
          plugins={MARKDOWN_PLUGINS}
          mermaid={diagrams}
          translations={translations}
          lineNumbers={false}
          tableMaxHeight={0}
          mode={isAnimating ? 'streaming' : 'static'}
          animated={isAnimating}
          isAnimating={isAnimating}
          components={PROSE_COMPONENTS}
        >
          {text}
        </Streamdown>
      </WordsContext.Provider>
    </LinkContext.Provider>
  )
}
