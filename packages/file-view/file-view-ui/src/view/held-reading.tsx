import { changedLines } from '@omne-harness/line-changes'
import { Component, createRef, type ReactNode } from 'react'

const PASSAGES = 'h1, h2, h3, h4, h5, h6, p, li, pre, tr, dt, dd'

type Sight = Readonly<{ top: number; bottom: number }>
type Passage = Readonly<{ words: string; within: Element; box: () => Sight }>
type Seen = Readonly<{
  words: readonly string[]
  inSight: readonly Readonly<{ at: number; top: number }>[]
  scroller: Element
  scrolled: number
}>

const scrolls = (element: Element): boolean =>
  element.scrollHeight > element.clientHeight &&
  /auto|scroll/u.test(getComputedStyle(element).overflowY)

function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement)
    if (scrolls(at)) return at
  return null
}

/** Each line of a block of code by itself: the block may be longer than the window. */
function linesOf(within: Element): readonly Passage[] {
  const pieces: Readonly<{ node: Node; from: number }>[] = []
  const texts = document.createTreeWalker(within, NodeFilter.SHOW_TEXT)
  let text = ''
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    pieces.push({ node, from: text.length })
    text += node.nodeValue ?? ''
  }
  let [start, piece] = [0, 0]
  return text.split('\n').map(words => {
    while ((pieces[piece + 1]?.from ?? Infinity) <= start) piece += 1
    const [here, offset] = [pieces[piece], start - (pieces[piece]?.from ?? 0)]
    start += words.length + 1
    return { words, within, box: () => boxAt(here?.node ?? within, offset) }
  })
}

function boxAt(node: Node, offset: number): Sight {
  const range = document.createRange()
  range.setStart(node, offset)
  range.setEnd(node, offset + 1)
  return range.getBoundingClientRect()
}

const passagesIn = (place: Element): readonly Passage[] =>
  [...place.querySelectorAll(PASSAGES)].flatMap(element =>
    element.tagName === 'PRE'
      ? linesOf(element)
      : [
          {
            words: element.textContent?.trim() ?? '',
            within: element,
            box: () => element.getBoundingClientRect(),
          },
        ],
  )

const bottomOfHeadOver = (place: Element): number =>
  place.parentElement?.querySelector(':scope > .omne-preview-bar')?.getBoundingClientRect()
    .bottom ?? 0

/** What the person has before them, first line first. Nothing where they have not scrolled: there the top stays. */
function seenIn(place: Element): Seen | null {
  const all = passagesIn(place)
  const scroller = all[0] === undefined ? null : scrollerOf(all[0].within)
  if (scroller === null || scroller.scrollTop === 0) return null
  const { top, bottom } = scroller.getBoundingClientRect()
  const sight = { top: Math.max(top, bottomOfHeadOver(place)), bottom }
  return {
    scroller,
    scrolled: scroller.scrollTop,
    words: all.map(({ words }) => words),
    inSight: all.flatMap(({ words, box }, at) => {
      if (words === '') return []
      const { top, bottom } = box()
      return bottom > sight.top && top < sight.bottom ? [{ at, top }] : []
    }),
  }
}

function placeAfter(
  before: readonly string[],
  after: readonly string[],
): (at: number) => number | null {
  const changes = changedLines(before, after)
  return at => {
    let grown = 0
    for (const { before: was, after: is } of changes) {
      if (at < was.start) break
      if (at < was.start + was.count) return null
      grown += is.count - was.count
    }
    return at + grown
  }
}

/** Scrolls until the first of what was seen that is still there stands where it stood. Answers what is still to be
 * held: all of it while the page only drew the same words again, nothing once they changed or the person scrolled. */
function hold(place: Element, seen: Seen): Seen | null {
  const { words, inSight, scroller, scrolled } = seen
  const now = passagesIn(place)
  if (now.length === words.length && now.every((each, at) => each.words === words[at]))
    return scroller.scrollTop === scrolled ? seen : null
  const placeOf = placeAfter(
    words,
    now.map(each => each.words),
  )
  for (const { at, top } of inSight) {
    const same = now[placeOf(at) ?? -1]
    if (same === undefined) continue
    scroller.scrollTop += same.box().top - top
    break
  }
  return null
}

type Props = Readonly<{
  version: unknown
  isResting: boolean
  children: ReactNode
}>

const RESTORE_WITHIN_MS = 5000

type Stood = Readonly<{ at: number; top: number }>

const mayScroll = (within: Element): readonly Element[] =>
  [within, ...within.querySelectorAll('*')].filter(element =>
    /auto|scroll/u.test(getComputedStyle(element).overflowY),
  )

/** Keeps what the person reads where it is on the screen when another version is drawn in place of this one.
 * A class, for only a class is asked before the page changes; a view may draw the new version a step later. */
export class HeldReading extends Component<Props> {
  private readonly place = createRef<HTMLDivElement>()
  private stood: Stood | null = null
  private leaving: () => void = () => undefined
  private restoring: () => void = () => undefined
  private seen: Seen | null = null
  private readonly drawn = new MutationObserver(() => {
    if (this.place.current !== null && this.seen !== null)
      this.seen = hold(this.place.current, this.seen)
  })

  private followScrolling(within: Element): () => void {
    const note = ({ target }: Event): void => {
      if (this.props.isResting || !(target instanceof Element)) return
      if (target.clientHeight > 0)
        this.stood = { at: mayScroll(within).indexOf(target), top: target.scrollTop }
    }
    within.addEventListener('scroll', note, { capture: true, passive: true })
    return () => within.removeEventListener('scroll', note, { capture: true })
  }

  private standAgain({ at, top }: Stood): void {
    this.restoring()
    const within = this.place.current?.parentElement
    if (within == null) return
    const go = (): void => {
      const scroller = mayScroll(within)[at]
      if (scroller === undefined || scroller.scrollHeight - scroller.clientHeight < top) return
      scroller.scrollTop = top
      this.restoring()
    }
    const drawing = new MutationObserver(go)
    const late = setTimeout(() => this.restoring(), RESTORE_WITHIN_MS)
    this.restoring = () => {
      drawing.disconnect()
      clearTimeout(late)
      this.restoring = () => undefined
    }
    drawing.observe(within, { subtree: true, childList: true, attributes: true })
    go()
  }

  override componentDidMount(): void {
    const within = this.place.current?.parentElement
    if (within != null) this.leaving = this.followScrolling(within)
    if (this.place.current !== null)
      this.drawn.observe(this.place.current, {
        subtree: true,
        childList: true,
        characterData: true,
      })
  }

  override componentWillUnmount(): void {
    this.drawn.disconnect()
    this.leaving()
    this.restoring()
  }

  override getSnapshotBeforeUpdate(before: Props): null {
    const { current } = this.place
    if (current !== null && before.version !== null && before.version !== this.props.version)
      this.seen = seenIn(current)
    return null
  }

  override componentDidUpdate(before: Props): void {
    if (before.isResting && !this.props.isResting && this.stood !== null)
      this.standAgain(this.stood)
  }

  override render(): ReactNode {
    return (
      <div ref={this.place} className="omne-file-body omne-under-head">
        {this.props.children}
      </div>
    )
  }
}
