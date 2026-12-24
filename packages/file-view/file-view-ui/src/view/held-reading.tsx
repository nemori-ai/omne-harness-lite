import { Component, createRef, type ReactNode } from 'react'

const PASSAGES = 'h1, h2, h3, h4, h5, h6, p, li, pre, tr, dt, dd'

type Passage = Readonly<{ words: string; nth: number; top: number }>

const scrolls = (element: Element): boolean =>
  element.scrollHeight > element.clientHeight &&
  /auto|scroll/u.test(getComputedStyle(element).overflowY)

function scrollerOf(element: Element): Element | null {
  for (let at = element.parentElement; at !== null; at = at.parentElement)
    if (scrolls(at)) return at
  return null
}

function passagesIn(place: Element): readonly (Omit<Passage, 'top'> & { element: Element })[] {
  const seen = new Map<string, number>()
  return [...place.querySelectorAll(PASSAGES)].flatMap(element => {
    const words = element.textContent?.trim() ?? ''
    if (words === '') return []
    const nth = seen.get(words) ?? 0
    seen.set(words, nth + 1)
    return [{ element, words, nth }]
  })
}

/** What the person has before them, first line first. Nothing where they have not scrolled: there the top stays. */
function passagesInSight(place: Element): readonly Passage[] {
  const all = passagesIn(place)
  const scroller = all[0] === undefined ? null : scrollerOf(all[0].element)
  if (scroller === null || scroller.scrollTop === 0) return []
  const sight = scroller.getBoundingClientRect()
  return all.flatMap(({ element, words, nth }) => {
    const { top } = element.getBoundingClientRect()
    return top >= sight.top && top < sight.bottom ? [{ words, nth, top }] : []
  })
}

/** Scrolls until the first of them that is still there stands where it stood. */
function holdPassages(place: Element, before: readonly Passage[]): void {
  if (before.length === 0) return
  const now = new Map(passagesIn(place).map(each => [`${String(each.nth)} ${each.words}`, each]))
  for (const { words, nth, top } of before) {
    const same = now.get(`${String(nth)} ${words}`)
    if (same === undefined) continue
    const scroller = scrollerOf(same.element)
    if (scroller !== null) scroller.scrollTop += same.element.getBoundingClientRect().top - top
    return
  }
}

type Props = Readonly<{ version: unknown; children: ReactNode }>

/** Keeps what the person reads where it is on the screen when another version is drawn in place of this one.
 * A class, for only a class is asked before the page changes; a view may draw the new version a step later. */
export class HeldReading extends Component<Props> {
  private readonly place = createRef<HTMLDivElement>()
  private seen: readonly Passage[] = []
  private readonly drawn = new MutationObserver(() => {
    if (this.place.current !== null) holdPassages(this.place.current, this.seen)
    this.seen = []
  })

  override componentDidMount(): void {
    if (this.place.current !== null)
      this.drawn.observe(this.place.current, {
        subtree: true,
        childList: true,
        characterData: true,
      })
  }

  override componentWillUnmount(): void {
    this.drawn.disconnect()
  }

  override getSnapshotBeforeUpdate(before: Props): null {
    const { current } = this.place
    if (current !== null && before.version !== this.props.version)
      this.seen = passagesInSight(current)
    return null
  }

  override componentDidUpdate(): void {}

  override render(): ReactNode {
    return (
      <div ref={this.place} className="omne-file-body">
        {this.props.children}
      </div>
    )
  }
}
