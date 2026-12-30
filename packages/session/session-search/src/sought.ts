import { foldText } from './fold.ts'

/** A word of what is looked for, and the pieces the texts are asked for. */
export type Sought = Readonly<{
  word: string
  pieces: readonly string[]
  /** Not a word of the asker: one that stands for theirs in another language. */
  elsewhere?: true
}>

// Scripts written without spaces: two characters at a time stand for a word, with no dictionary.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u
const RUNS =
  /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]+|[^\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]+/gu
// Punctuation of any script. Not what a name, a path or a flag may begin or end with.
const EDGES = /^[\s`\|~[\p{P}--[#%\&*@\/\\_\-]]]+|[\s`\|~[\p{P}--[#%\&*@\/\\_\-]]]+$/gv

function piecesOf(run: string): readonly string[] {
  if (!UNSPACED.test(run)) return [run.replaceAll(EDGES, '')].filter(piece => piece !== '')
  const points = Array.from(run)
  if (points.length <= 2) return [run]
  return points.slice(1).map((point, at) => points[at]! + point)
}

/** How many pieces are looked for at most: of the asker's own words, and of those that stand for them elsewhere. */
export type SoughtLimits = Readonly<{ own: number; elsewhere: number }>

/** The words of a text a person or an agent wrote in its own way: spaces part them. Pieces that `beside` holds are looked for already, and take none of the room here. */
export function soughtIn(
  text: string,
  most: number,
  beside: readonly Sought[] = [],
): readonly Sought[] {
  const held = new Set(beside.flatMap(({ pieces }) => pieces))
  const seen = new Set<string>()
  const words: Sought[] = []
  for (const given of text.split(/[\s\p{Cc}]+/u)) {
    const word = given.replaceAll(EDGES, '')
    const pieces = (foldText(word).match(RUNS) ?? []).flatMap(piecesOf).filter(piece => {
      const fresh = !held.has(piece) && !seen.has(piece) && seen.size < most
      if (fresh) seen.add(piece)
      return fresh
    })
    if (pieces.length > 0) words.push({ word, pieces })
  }
  const single = ({ pieces }: Sought) => pieces.every(piece => /^[\p{ASCII}]$/u.test(piece))
  const telling = words.filter(word => !single(word))
  return telling.length > 0 ? telling : words
}

/** What is asked for and what stands for it in other languages, each with room of its own: neither crowds the other out. */
export function soughtWith(
  text: string,
  elsewhere: string,
  limits: SoughtLimits,
): readonly Sought[] {
  const own = soughtIn(text, limits.own)
  if (own.length === 0) return own
  const more = soughtIn(elsewhere, limits.elsewhere, own)
  return [...own, ...more.map(word => ({ ...word, elsewhere: true as const }))]
}
