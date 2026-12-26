import AIMarkdown, {
  createRemendPreprocessor,
  defaultUrlTransform,
  extendSanitizeSchema,
  useAIMarkdownDocument,
  useSmoothStream,
  type AIMDContentPreprocessor,
  type AIMarkdownCustomComponents,
  type AIMarkdownTypographyComponent,
} from '@ai-markdown/react'
import { removeComments } from '@ai-markdown/react/plugins'
import { createContext, useContext, useMemo, type ReactNode } from 'react'

import { useReducedMotion } from '../motion/motion.ts'
import { PictureGroup } from '../patterns/picture.tsx'
import { HEADINGS, jumpTo, sectionId } from './anchors.tsx'
import { ProseCodeBlock, type HastElement } from './code-block.tsx'
import { useDarkTheme } from './markdown-diagrams.ts'
import { CodeWholeContext, StreamContext } from './stream.ts'
import { EMBEDDED_IMAGE, EmbeddedImagesContext, ProseImage } from './image.tsx'
import { ProseTable } from './table.tsx'
import { PROSE_TRANSLATIONS, type ProseTranslations } from './translations.ts'
import { WordsContext } from './words.ts'

const EXTERNAL_REL = 'noreferrer noopener'

type LinkOptions = Readonly<{
  unlinked?: boolean | undefined
  onLink?: ((href: string) => boolean) | undefined
  pieces?: readonly ReactNode[] | undefined
}>

const PIECE = /^#omne-piece-(\d+)$/u

export const pieceMark = (at: number): string => `[ ](#omne-piece-${String(at)})`

const LinkContext = createContext<LinkOptions>({})

function isFootnoteLink(node: HastElement | undefined): boolean {
  const properties = node?.properties ?? {}
  return 'dataFootnoteRef' in properties || 'dataFootnoteBackref' in properties
}

function ProseLink({
  children,
  href,
  id,
  node,
}: {
  children?: ReactNode
  href?: string | undefined
  id?: string | undefined
  node?: HastElement | undefined
}) {
  const { onLink, unlinked, pieces } = useContext(LinkContext)
  const { clobberPrefix } = useAIMarkdownDocument()
  if (href === undefined || href === '') return <span>{children}</span>
  const local = `#${clobberPrefix}`
  const footnote = isFootnoteLink(node)
  const address = footnote || !href.startsWith(local) ? href : `#${href.slice(local.length)}`
  const piece = pieces?.[Number(PIECE.exec(address)?.[1] ?? Number.NaN)]
  if (piece !== undefined) return piece
  if (unlinked) return <span>{children}</span>
  const inPage = address.startsWith('#')
  return (
    <a
      href={address}
      id={footnote ? id : undefined}
      target={inPage ? undefined : '_blank'}
      rel={inPage ? undefined : EXTERNAL_REL}
      onClick={event => {
        if (footnote) {
          event.preventDefault()
          jumpTo(address.slice(1))
        } else if (inPage) {
          event.preventDefault()
          if (!jumpTo(sectionId(clobberPrefix, address.slice(1)))) onLink?.(address)
        } else if (onLink?.(address)) event.preventDefault()
      }}
    >
      {children}
    </a>
  )
}

const COMPONENTS = {
  ...HEADINGS,
  pre: ProseCodeBlock,
  table: ProseTable,
  a: ProseLink,
  img: ProseImage,
} satisfies AIMarkdownCustomComponents

const ENGINE_PLUGINS = [removeComments]

const EMBEDDED_SCHEMA = extendSanitizeSchema(schema => {
  schema.protocols = { ...schema.protocols, src: [...(schema.protocols?.['src'] ?? []), 'data'] }
})
const EMBEDDED_URLS: NonNullable<React.ComponentProps<typeof AIMarkdown>['urlTransform']> = (
  url,
  key,
  node,
) =>
  key === 'src' && node.tagName === 'img' && EMBEDDED_IMAGE.test(url)
    ? url
    : defaultUrlTransform(url, key, node)

const STREAMING_REPAIR: AIMDContentPreprocessor[] = [createRemendPreprocessor()]
const SETTLED: AIMDContentPreprocessor[] = []

const Typography: AIMarkdownTypographyComponent = ({ children, style }) => (
  <div className="omne-prose" style={style}>
    {children}
  </div>
)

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
  readonly embeddedImages?: boolean
  readonly codeWhole?: boolean
  readonly translations?: ProseTranslations
  readonly onLink?: (href: string) => boolean
  readonly pieces?: readonly ReactNode[]
}

export function Prose({
  text,
  isAnimating = false,
  ownWords = false,
  unlinked = false,
  embeddedImages = false,
  codeWhole = false,
  translations = PROSE_TRANSLATIONS,
  onLink,
  pieces,
}: ProseProps): React.JSX.Element {
  const dark = useDarkTheme()
  const links = useMemo(() => ({ unlinked, onLink, pieces }), [unlinked, onLink, pieces])
  const paced = useSmoothStream({ content: text, streaming: isAnimating })
  const still = useReducedMotion()
  const content = still ? text : paced.content
  const streaming = still ? isAnimating : paced.streaming
  const stream = useMemo(() => ({ streaming, length: content.length }), [streaming, content])
  if (ownWords && !isMarkdownShaped(text)) {
    return <span className="whitespace-pre-wrap">{text}</span>
  }
  return (
    <LinkContext.Provider value={links}>
      <WordsContext.Provider value={translations}>
        <StreamContext.Provider value={stream}>
          <CodeWholeContext.Provider value={codeWhole}>
            <EmbeddedImagesContext.Provider value={embeddedImages}>
              <PictureGroup>
                <AIMarkdown
                  content={content}
                  streaming={streaming}
                  colorScheme={dark ? 'dark' : 'light'}
                  contentPreprocessors={streaming ? STREAMING_REPAIR : SETTLED}
                  enginePlugins={ENGINE_PLUGINS}
                  customComponents={COMPONENTS}
                  {...(embeddedImages
                    ? { sanitizeSchema: EMBEDDED_SCHEMA, urlTransform: EMBEDDED_URLS }
                    : {})}
                  Typography={Typography}
                />
              </PictureGroup>
            </EmbeddedImagesContext.Provider>
          </CodeWholeContext.Provider>
        </StreamContext.Provider>
      </WordsContext.Provider>
    </LinkContext.Provider>
  )
}
