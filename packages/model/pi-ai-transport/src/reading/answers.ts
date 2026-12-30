import type { JsonLimits, JsonValue } from '@omne-harness/json-text'
import {
  floatsOf,
  packVector,
  type EmbeddingForm,
  type Embeddings,
  type EmbeddingSpace,
  type PackedVector,
  type Ranking,
} from '@omne-harness/model-contract'

const member = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

const numberOf = (value: JsonValue | undefined): number | null => {
  const number = value?.kind === 'number' ? Number(value.lexeme) : Number.NaN
  return Number.isFinite(number) ? number : null
}

const placeOf = (value: JsonValue | undefined, places: number): number | null => {
  const place = numberOf(value)
  return place !== null && Number.isInteger(place) && place >= 0 && place < places ? place : null
}

/** A vector as an upstream writes one, floats in base64 or a list of numbers, made ours. */
function vectorOf(value: JsonValue | undefined, dimensions: number): PackedVector | null {
  if (value?.kind === 'string') {
    const floats = floatsOf(value.value)
    return floats?.length === dimensions ? packVector(floats) : null
  }
  if (value?.kind !== 'array' || value.items.length !== dimensions) return null
  const numbers = value.items.map(numberOf)
  return numbers.includes(null) ? null : packVector(numbers.map(Number))
}

function vectorsOf(
  value: JsonValue | undefined,
  dimensions: number,
): readonly PackedVector[] | null {
  if (value?.kind !== 'array' || value.items.length === 0) return null
  const vectors = value.items.map(item => vectorOf(item, dimensions))
  return vectors.some(vector => vector === null) ? null : vectors.map(String)
}

/** What each entry holds at the place it names; null unless every place is named once, whatever the order they came in. */
function inPlaces<T>(
  entries: JsonValue | undefined,
  places: number,
  read: (entry: JsonValue) => T | null,
): readonly T[] | null {
  if (entries?.kind !== 'array' || entries.items.length !== places) return null
  const held = new Map<number, T>()
  for (const entry of entries.items) {
    const place = placeOf(member(entry, 'index'), places)
    const one = read(entry)
    if (place === null || one === null || held.has(place)) return null
    held.set(place, one)
  }
  return Array.from({ length: places }, (_, place) => held.get(place)!)
}

/** The vectors of an answer by the item they are of; null when it does not answer every item as asked. */
export function readEmbeddings(
  answer: JsonValue,
  asked: Readonly<{ items: number; space: EmbeddingSpace; form: EmbeddingForm }>,
): Embeddings | null {
  const { items, space, form } = asked
  const dimensions = Number(space.dimensions)
  const data = member(answer, 'data')
  if (form === 'many') {
    const vectors = inPlaces(data, items, entry =>
      vectorsOf(member(entry, 'embeddings'), dimensions),
    )
    return vectors === null ? null : { space, form, vectors }
  }
  const vectors = inPlaces(data, items, entry => vectorOf(member(entry, 'embedding'), dimensions))
  return vectors === null ? null : { space, form, vectors }
}

/** The order an answer gives; null when it names a document twice, one that is not there, or not as many as asked. */
export function readRanking(
  answer: JsonValue,
  asked: Readonly<{ documents: number; top: number }>,
): Ranking | null {
  const results = member(answer, 'results')
  if (results?.kind !== 'array' || results.items.length !== Math.min(asked.top, asked.documents))
    return null
  const named = new Set<number>()
  const ranking: { document: number; score: number }[] = []
  for (const result of results.items) {
    const document = placeOf(member(result, 'index'), asked.documents)
    const score = numberOf(member(result, 'relevance_score'))
    if (document === null || score === null || named.has(document)) return null
    named.add(document)
    ranking.push({ document, score })
  }
  return ranking.toSorted((a, b) => b.score - a.score || a.document - b.document)
}

export type ReadingUsage = Readonly<{
  tokens: string | null
  searches: string | null
  cost: string | null
  provider: string | null
}>

const lexemeOf = (value: JsonValue | undefined): string | null =>
  value?.kind === 'number' ? value.lexeme : null

export function usageOf(answer: JsonValue): ReadingUsage {
  const usage = member(answer, 'usage')
  const provider = member(answer, 'provider')
  return {
    tokens: lexemeOf(member(usage, 'total_tokens')),
    searches: lexemeOf(member(usage, 'search_units')),
    cost: lexemeOf(member(usage, 'cost')),
    provider: provider?.kind === 'string' && provider.value !== '' ? provider.value : null,
  }
}

/** Limits by the bytes alone: how many numbers an answer holds follows from how long it is. */
export const answerLimits = (maxBytes: number, base: JsonLimits): JsonLimits => ({
  ...base,
  maxBytes,
  maxItems: maxBytes,
  maxStringLength: maxBytes,
})
