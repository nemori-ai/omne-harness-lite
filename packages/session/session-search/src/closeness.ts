import type { Span } from './regex.ts'
import type { SoughtLimits } from './sought.ts'
import { SNIPPET_WIDE, type Snippet, snippetAt } from './snippet.ts'

// Okapi BM25.

/** `k1`: how soon more of the same word stops to count. `b`: how much the length of a text counts, against the usual one. */
export type ClosenessRanking = Readonly<{ k1: number; b: number; usualLength: number }>

export type ClosestLimits = Readonly<{
  ranking: ClosenessRanking
  judged: number
  rowsOfTheRarest: number
  measuredRows: number
  /** A text of so many bytes counts half: a long one holds many words by its length alone. */
  longTextBytes: number
  pieces: SoughtLimits
  /** How soon a place further down stops to count where two orders are joined. */
  joining: number
}>

export type Weighed = Readonly<{ piece: string; weight: number }>
export type Closeness = Readonly<{
  score: number
  found: readonly number[]
}>

const MOST_COUNTED = 20
const MOST_PLACES = 64

/** What a piece weighs that `holding` of `total` texts hold. Never below zero. */
export const weightOf = (total: number, holding: number): number =>
  Math.log(1 + (Math.max(0, total - holding) + 0.5) / (holding + 0.5))

function placesOf(text: string, piece: string, most: number): number[] {
  const places: number[] = []
  for (let at = text.indexOf(piece); at >= 0 && places.length < most;) {
    places.push(at)
    at = text.indexOf(piece, at + piece.length)
  }
  return places
}

/** Both the text and the pieces are folded. Null: none of them stands in it. */
export function closenessOf(
  text: string,
  pieces: readonly Weighed[],
  { k1, b, usualLength }: ClosenessRanking,
): Closeness | null {
  const length = k1 * (1 - b + (b * text.length) / usualLength)
  const found: number[] = []
  let score = 0
  for (const [at, { piece, weight }] of pieces.entries()) {
    const times = placesOf(text, piece, MOST_COUNTED).length
    if (times === 0) continue
    found.push(at)
    score += (weight * times * (k1 + 1)) / (times + length)
  }
  return found.length === 0 ? null : { score, found }
}

type Place = Span & Readonly<{ at: number; weight: number }>

function heaviestWindow(places: readonly Place[], width: number): readonly Place[] {
  const held = new Map<number, number>()
  let weight = 0
  let start = 0
  let best = { weight: -1, from: 0, to: 0 }
  for (const [end, place] of places.entries()) {
    const times = held.get(place.at) ?? 0
    held.set(place.at, times + 1)
    if (times === 0) weight += place.weight
    while (start < end && place.end - places[start]!.start > width) {
      const left = places[start]!
      const now = held.get(left.at)! - 1
      held.set(left.at, now)
      if (now === 0) weight -= left.weight
      start += 1
    }
    if (weight > best.weight + 1e-9) best = { weight, from: start, to: end + 1 }
  }
  return places.slice(best.from, best.to)
}

function joined(text: string, places: readonly Place[]): Span[] {
  const spans: Span[] = []
  for (const { start, end } of places) {
    const last = spans.at(-1)
    if (last !== undefined && text.slice(last.end, start).trim() === '')
      spans[spans.length - 1] = { start: last.start, end: Math.max(last.end, end) }
    else spans.push({ start, end })
  }
  return spans
}

/** Where in the text the most telling pieces stand together, every one of them marked. */
export function passageOf(text: string, folded: string, pieces: readonly Weighed[]): Snippet {
  const places = pieces
    .flatMap(({ piece, weight }, at) =>
      placesOf(folded, piece, MOST_PLACES).map(start => ({
        start,
        end: start + piece.length,
        at,
        weight,
      })),
    )
    .sort((left, right) => left.start - right.start || right.end - left.end)
  const window = Math.floor(SNIPPET_WIDE * 0.7)
  return snippetAt(text, joined(text, heaviestWindow(places, window)), SNIPPET_WIDE)
}
