import type { Span } from './regex.ts'
import { SNIPPET_WIDE, type Snippet, snippetAt } from './snippet.ts'

// How close a text comes to what is looked for: Okapi BM25 with the constants the literature
// gives. A word counts for more the fewer texts hold it, less with each repetition, and less in a
// long text.

export type Weighed = Readonly<{ piece: string; weight: number }>
export type Closeness = Readonly<{
  score: number
  /** Which of the pieces stand in the text, by their place in the list. */
  found: readonly number[]
}>

const SATURATION = 1.2
const LENGTH_SHARE = 0.75
/** The length of a message of the usual size, in UTF-16 units: a text this long is not marked down. */
const USUAL_LENGTH = 1500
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
export function closenessOf(text: string, pieces: readonly Weighed[]): Closeness | null {
  const length = SATURATION * (1 - LENGTH_SHARE + (LENGTH_SHARE * text.length) / USUAL_LENGTH)
  const found: number[] = []
  let score = 0
  for (const [at, { piece, weight }] of pieces.entries()) {
    const times = placesOf(text, piece, MOST_COUNTED).length
    if (times === 0) continue
    found.push(at)
    score += (weight * times * (SATURATION + 1)) / (times + length)
  }
  return found.length === 0 ? null : { score, found }
}

type Place = Span & Readonly<{ at: number; weight: number }>

/** The places inside one window: those of the window whose different pieces weigh the most, the first of them. */
function richest(places: readonly Place[], width: number): readonly Place[] {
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
  return snippetAt(text, joined(text, richest(places, window)), SNIPPET_WIDE)
}
