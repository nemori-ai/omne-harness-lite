/** The tokens of a text as the upstream counts them; null while they cannot be counted. */
export type TextCount = (text: string) => Promise<number | null>

const SENTENCE_END = /[.?!。？！…](?=\s|$|[^\s.?!。？！…])|\n/gu
const SPACE = /\s/gu

/** The end of the match nearest to the middle, among those in the middle half; 0 when none is. */
function nearest(text: string, pattern: RegExp): number {
  const middle = text.length / 2
  let best = 0
  for (const { index, 0: matched } of text.matchAll(pattern)) {
    const end = index + matched.length
    if (end < text.length / 4 || end > (text.length * 3) / 4) continue
    if (best === 0 || Math.abs(end - middle) < Math.abs(best - middle)) best = end
  }
  return best
}

function cutOf(text: string): number {
  const at = nearest(text, SENTENCE_END) || nearest(text, SPACE) || Math.ceil(text.length / 2)
  return text.codePointAt(at - 1)! > 0xffff ? at + 1 : at
}

/** A text as pieces of at most so many tokens, cut where a sentence or a line ends when one does. A text is never
 *  more tokens than it has bytes, so with no count to go by the bytes hold the limit. */
export async function piecesWithin(
  text: string,
  most: number,
  count: TextCount,
): Promise<readonly string[]> {
  const whole = text.trim()
  if (whole === '') return []
  if (Buffer.byteLength(whole) <= most) return [whole]
  const tokens = await count(whole)
  if (tokens !== null && tokens <= most) return [whole]
  const at = cutOf(whole)
  if (at >= whole.length) return [whole]
  return [
    ...(await piecesWithin(whole.slice(0, at), most, count)),
    ...(await piecesWithin(whole.slice(at), most, count)),
  ]
}
