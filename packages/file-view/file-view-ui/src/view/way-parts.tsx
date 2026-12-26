import { AS_TEXT, type SourceFacts } from '@omne-harness/file-view-contract'
import type { NotDrawn } from '@omne-harness/shell-contract'
import { InlineNotice } from '@omne-harness/ui-kit'
import { Fragment, useCallback, useEffect, useState } from 'react'
import type { ViewOffer, WayToDraw } from '../model/view-offer.ts'
import {
  lackWords,
  notDrawnWords,
  tooLargeWords,
  tornWords,
  unreadWords,
  type WayNote,
} from '../model/way-words.ts'
import type { FileDraftPort, FileViewGiven } from '../view-point.ts'
import { DraftedText } from './drafted-text.tsx'
import { useKeepWords } from './fallback-preview.tsx'
import { lacksWay, type Way } from './use-way.ts'

/** What the view did not draw, said; and the file as it is written, when it is text. */
function InItsPlace({
  why,
  given,
  isText,
  retry,
  needText,
}: Readonly<{
  why: NotDrawn
  given: FileViewGiven
  isText: boolean
  retry: () => void
  needText: () => void
}>) {
  const [version] = useState(given.file.version)
  const keep = useKeepWords()
  useEffect(() => {
    if (given.file.version !== version) retry()
  }, [given.file.version, version, retry])
  const { ownsSave } = given
  useEffect(() => {
    ownsSave(false)
    needText()
  }, [ownsSave, needText])
  const isBroken = why.kind === 'threw'
  return (
    <>
      <InlineNotice tone={isBroken ? 'danger' : 'neutral'} role="status">
        <p>{`${notDrawnWords(why)}${isText ? '。下面是它的原文' : keep}`}</p>
      </InlineNotice>
      {isText ? <DraftedText {...given} /> : null}
    </>
  )
}

/** The view that was chosen, drawn anew for another version once it could not draw this one. */
export function DrawnView({
  view,
  offer,
  given,
  readOnly,
  needText,
}: Readonly<{
  view: WayToDraw
  offer: ViewOffer
  given: FileViewGiven
  readOnly: FileDraftPort | null
  /** Told that the view did not draw it: the file as it is written is to stand there. */
  needText: () => void
}>) {
  const [tries, setTries] = useState(0)
  const retry = useCallback(() => setTries(count => count + 1), [])
  const isText = readOnly !== null
  return (
    <Fragment key={`${view.by} ${view.id} ${String(tries)}`}>
      {offer.draw(view, given, why =>
        why === null ? (
          <DraftedText {...given} draft={readOnly} />
        ) : (
          <InItsPlace
            why={why}
            given={{ ...given, draft: readOnly }}
            isText={isText}
            retry={retry}
            needText={needText}
          />
        ),
      )}
    </Fragment>
  )
}

/** What is to be said of the way it is opened in. `isAhead`: before what was heard of the file itself. */
export function wayNoteOf(
  way: Way,
  { name, isDrafted, isEdited }: Readonly<{ name: string; isDrafted: boolean; isEdited: boolean }>,
): (WayNote & Readonly<{ isAhead: boolean }>) | null {
  const { instead, offered, asleep, turnTo } = way
  if (instead !== null)
    return {
      text: '现在能画成图了',
      tone: 'info',
      action: { label: `换成「${instead.title}」`, onClick: () => turnTo(instead) },
      isAhead: true,
    }
  if (isDrafted && !isEdited)
    return {
      text: '画的是存着的那一版，你有没存的改动',
      tone: 'info',
      action: { label: '回到「文字与代码」', onClick: () => turnTo(AS_TEXT) },
      isAhead: true,
    }
  if (offered.unread !== null)
    return { text: unreadWords(offered.unread), tone: 'neutral', isAhead: false }
  if (way.toldAsText !== 'yes' || !lacksWay(way, name)) return null
  const [torn] = offered.conflicts
  if (torn !== undefined) return { text: tornWords(torn.by), tone: 'neutral', isAhead: false }
  // The text is there already: nothing is said until it is known what to say.
  if (asleep.plugins.length === 0 && asleep.rest === 'reading') return null
  return { text: `${lackWords(asleep)}，先按文字显示`, tone: 'neutral', isAhead: false }
}

/** Nothing draws it, or nothing yet that was asked for: which it is, and what can still be done. */
export function NotOpened({
  way,
  facts,
  maxBytes,
}: Readonly<{ way: Way; facts: SourceFacts; maxBytes: number }>) {
  const keep = useKeepWords()
  const { offered, asleep, readUnasked, isHeldBack } = way
  const [torn] = offered.conflicts
  const why =
    offered.unread !== null
      ? unreadWords(offered.unread)
      : torn !== undefined
        ? tornWords(torn.by)
        : lackWords(asleep)
  const isLarge = isHeldBack || facts.bytes > maxBytes
  const said = `${why}${isLarge ? `。${tooLargeWords(facts.bytes)}` : ''}${keep}`
  return isHeldBack ? (
    <InlineNotice
      tone="neutral"
      role="status"
      action={{ label: '按文字打开', onClick: readUnasked }}
    >
      <p>{said}</p>
    </InlineNotice>
  ) : (
    <p role="status">{said}</p>
  )
}
