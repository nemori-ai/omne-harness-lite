import { Button, pieceMark, Prose } from '@omne-harness/ui-kit'
import { createContext, useContext, useMemo, useState } from 'react'
import { linesSaid } from '../model/words.ts'
import { withMarks, type SaidMention } from '../model/said-mentions.ts'
import { PointingContext } from './mention-picker.tsx'
import { PreviewContext } from './preview.tsx'

export const NO_MENTIONS: readonly SaidMention[] = []
/** The things the person pointed at in the message these words are of. */
export const SaidMentionsContext = createContext(NO_MENTIONS)

const SAID = { gone: '已不在', cannot: '现在打不开', nobody: '现在打不开这一种' } as const

/** Opens what was pointed at as it is now, at the lines that were pointed at. */
function SaidChip({ mention }: Readonly<{ mention: SaidMention }>) {
  const pointing = useContext(PointingContext)
  const preview = useContext(PreviewContext)
  const [said, say] = useState<string | null>(null)
  const { shown, lines, quote } = mention
  const open = async (): Promise<void> => {
    say(null)
    const answer = (await pointing?.open(mention)) ?? 'nobody'
    if (answer !== 'opened') return say(SAID[answer])
    preview?.showPointed(mention)
  }
  const label = `打开 ${shown.replace(/^@/u, '')}${lines === undefined ? '' : `，${linesSaid(lines)}`}`
  return (
    <>
      <Button
        variant="link"
        className="omne-pointed omne-pointed-link"
        aria-label={label}
        title={quote ?? ''}
        onClick={() => void open()}
      >
        {shown}
      </Button>
      {said === null ? null : (
        <span role="status" className="omne-pointed-said">
          {said}
        </span>
      )}
    </>
  )
}

/** What came along beside the words, not in them. */
export function SaidBeside() {
  const beside = useContext(SaidMentionsContext).filter(({ at }) => at === null)
  if (beside.length === 0) return null
  return (
    <p className="omne-message-note">
      指给它的{' '}
      {beside.map((mention, at) => (
        <SaidChip key={at} mention={mention} />
      ))}
    </p>
  )
}

export function SaidWords({
  text,
  live,
  onLink,
}: Readonly<{
  text: string
  live: boolean
  onLink: ((href: string) => boolean) | undefined
}>) {
  const mentions = useContext(SaidMentionsContext)
  const marked = useMemo(() => withMarks(text, mentions, pieceMark), [text, mentions])
  const pieces = useMemo(
    () => marked.marked.map((mention, at) => <SaidChip key={at} mention={mention} />),
    [marked],
  )
  return (
    <Prose
      text={marked.text}
      isAnimating={live}
      {...(pieces.length === 0 ? {} : { pieces })}
      {...(onLink === undefined ? {} : { onLink })}
    />
  )
}
