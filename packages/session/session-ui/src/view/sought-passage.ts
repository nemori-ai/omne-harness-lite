const PASSAGES = 'p, li, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6'
const MARKED = 'omne-sought'

export type Sought = Readonly<{ element: Element; line: Range | null; words: readonly Range[] }>

type Span = readonly [from: number, to: number]

function rangeOf(element: Element, [from, to]: Span): Range | null {
  const range = document.createRange()
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let begun = false
  let past = 0
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (!begun && from < past + length) {
      range.setStart(node, from - past)
      begun = true
    }
    if (begun && to <= past + length) {
      range.setEnd(node, to - past)
      return range
    }
    past += length
  }
  return null
}

function wordsIn(text: string, words: readonly string[]): readonly Span[] {
  const spans: Span[] = []
  for (const word of words)
    for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length))
      spans.push([at, at + word.length])
  return spans
}

/** The passage of a row, and the line in it, with the most of the words; the first of equals. */
export function soughtPassage(row: Element, asked: readonly string[]): Sought | null {
  const words = [...new Set(asked.map(word => word.toLowerCase()))].filter(word => word !== '')
  let most = 0
  let best: Readonly<{ element: Element; text: string; line: Span }> | null = null
  for (const element of row.querySelectorAll(PASSAGES)) {
    const text = element.textContent.toLowerCase()
    let start = 0
    for (const line of text.split('\n')) {
      const held = words.filter(word => line.includes(word)).length
      if (held > most) {
        most = held
        best = { element, text, line: [start, start + line.length] }
      }
      start += line.length + 1
    }
  }
  if (best === null) return null
  const { element, text, line } = best
  const found = wordsIn(text, words).flatMap(span => rangeOf(element, span) ?? [])
  return { element, line: rangeOf(element, line), words: found }
}

/** Opens what keeps the passage folded away, as its own trigger does; whether anything had to be. */
export function unfold({ element, line }: Sought, row: Element): boolean {
  let opened = false
  for (let at: Element | null = element; at !== null && at !== row; at = at.parentElement) {
    if (at.id === '') continue
    const { height, bottom } = at.getBoundingClientRect()
    if (height > 0 && (line ?? element).getBoundingClientRect().bottom <= bottom) continue
    const trigger = row.querySelector<HTMLElement>(
      `[aria-expanded="false"][aria-controls="${CSS.escape(at.id)}"]`,
    )
    trigger?.click()
    opened ||= trigger !== null
  }
  return opened
}

/** Once what was opened stands at its full height. */
export async function unfolded(row: Element): Promise<void> {
  await new Promise(done => requestAnimationFrame(done))
  const moving = row.getAnimations({ subtree: true }).filter(each => each instanceof CSSTransition)
  await Promise.allSettled(moving.map(each => each.finished))
}

export function bringToMiddle({ element, line }: Sought, scroller: Element): void {
  element.scrollIntoView({ block: 'center' })
  if (line === null) return
  const [at, view] = [line.getBoundingClientRect(), scroller.getBoundingClientRect()]
  scroller.scrollTop += (at.top + at.bottom - view.top - view.bottom) / 2
}

export function markWords(words: readonly Range[]): void {
  if (words.length === 0) CSS.highlights?.delete(MARKED)
  else CSS.highlights?.set(MARKED, new Highlight(...words))
}
