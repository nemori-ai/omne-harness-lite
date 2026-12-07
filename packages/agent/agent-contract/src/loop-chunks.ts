import { estimateLiveTokens } from '@omne-harness/model-contract'

// A sentence ends after a run of . ! ? 。 ！ ？ that whitespace or the end follows, or at a line break.
const SENTENCE = /[^\n]*?(?:[.!?。！？]+(?=\s|$)|\n|$)\s*/gu

function sentencesOf(text: string): string[] {
  return [...text.matchAll(SENTENCE)].map(match => match[0]).filter(each => each !== '')
}

// Pieces of the sentence as they stand in it: each but the last within the limit once trimmed.
function cut(sentence: string, limit: number): string[] {
  const pieces: string[] = []
  let piece = ''
  for (const point of sentence) {
    if (piece.trim() !== '' && estimateLiveTokens((piece + point).trim()) > limit) {
      pieces.push(piece)
      piece = ''
    }
    piece += point
  }
  return [...pieces, piece]
}

/** The text in pieces of at most `limit` tokens by the live estimate, cut where a sentence or a line ends; a sentence over the limit alone is cut where it must. */
export function chunks(text: string, limit: number): string[] {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError('the limit is not a whole number of tokens')
  const out: string[] = []
  let open = ''
  for (const sentence of sentencesOf(text)) {
    if (estimateLiveTokens((open + sentence).trim()) <= limit) {
      open += sentence
      continue
    }
    if (open.trim() !== '') out.push(open.trim())
    open = ''
    const pieces = cut(sentence, limit)
    out.push(...pieces.slice(0, -1).flatMap(piece => (piece.trim() === '' ? [] : [piece.trim()])))
    open = pieces.at(-1) ?? ''
  }
  if (open.trim() !== '') out.push(open.trim())
  return out
}
