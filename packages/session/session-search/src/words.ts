import type { Span } from './regex.ts'
import { SNIPPET_CONTEXT } from './snippet.ts'

const BLANK = /^\s*$/u

/** The words of a place from its first on, as long as only blanks stand between one and the next. */
function together(text: string, spans: readonly Span[]): Span {
  const [first, ...others] = spans.toSorted((a, b) => a.start - b.start)
  let { end } = first!
  for (const next of others) {
    if (!BLANK.test(text.slice(end, next.start))) break
    end = Math.max(end, next.end)
  }
  return { start: first!.start, end }
}

/** Where every word stands: a place that one snippet shows whole, the first of those there are, or
 * else the closest. Null: one of them is not in the text. Linear in the text for each word. */
export function placeOfWords(text: string, words: readonly string[]): Span | null {
  const find = (word: string, from: number): Span | null => {
    const start = text.indexOf(word, from)
    return start < 0 ? null : { start, end: start + word.length }
  }
  const enough = Math.max(SNIPPET_CONTEXT, words.join('').length)
  let closest: readonly Span[] | null = null
  let width = Infinity
  let place = words.map(word => find(word, 0))
  while (width > enough && place.every(span => span !== null)) {
    const spans = place
    const start = Math.min(...spans.map(span => span.start))
    const wide = Math.max(...spans.map(span => span.end)) - start
    if (wide < width) [closest, width] = [spans, wide]
    // The word that stands first goes on to where it is nearest to the one after it, or past that.
    const after = Math.min(...spans.map(span => (span.start === start ? Infinity : span.start)))
    const nearest = (word: string) => (after === Infinity ? -1 : text.lastIndexOf(word, after))
    place = spans.map((span, at) =>
      span.start === start ? find(words[at]!, Math.max(start + 1, nearest(words[at]!))) : span,
    )
  }
  return closest === null ? null : together(text, closest)
}
