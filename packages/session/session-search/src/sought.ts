import { foldText } from './fold.ts'

/** A word of what is looked for, and the pieces the texts are asked for. */
export type Sought = Readonly<{ word: string; pieces: readonly string[] }>

const MOST_PIECES = 48
// Scripts written without spaces: two characters at a time stand for a word, with no dictionary.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u
const RUNS =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]+|[^\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]+/gu
const EDGES =
  /^[\s\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'`,.;:?!、。]+|[\s\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'`,.;:?!、。]+$/gu

function piecesOf(run: string): readonly string[] {
  if (!UNSPACED.test(run)) return [run.replaceAll(EDGES, '')].filter(piece => piece !== '')
  const points = Array.from(run)
  if (points.length <= 2) return [run]
  return points.slice(1).map((point, at) => points[at]! + point)
}

/** The words of a text a person or an agent wrote in its own way: spaces part them. */
export function soughtIn(text: string): readonly Sought[] {
  const seen = new Set<string>()
  const words: Sought[] = []
  for (const given of text.split(/[\s\p{Cc}]+/u)) {
    const word = given.replaceAll(EDGES, '')
    const pieces = (foldText(word).match(RUNS) ?? []).flatMap(piecesOf).filter(piece => {
      const fresh = !seen.has(piece) && seen.size < MOST_PIECES
      if (fresh) seen.add(piece)
      return fresh
    })
    if (pieces.length > 0) words.push({ word, pieces })
  }
  const single = ({ pieces }: Sought) => pieces.every(piece => /^[\p{ASCII}]$/u.test(piece))
  const telling = words.filter(word => !single(word))
  return telling.length > 0 ? telling : words
}
