import type { ContentReference } from '@omne-harness/content-block'
import { judgeMediaType, type Modality } from '@omne-harness/modality'
import { generationReference } from './generation-call.ts'
import type { ModelFailure } from './result.ts'

export type ReadingPart =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'media'; ref: ContentReference }>

/** One thing an embedding or a rerank call reads: its parts are read together and give one result. */
export type ReadingItem = readonly [ReadingPart, ...ReadingPart[]]

/** A place in what was given that a model does not take: what stands there, and what it takes. */
export type AskProblem = Readonly<{ at: string; given: string; takes: string }>
export type AskRefusal = Extract<ModelFailure, { kind: 'invalid' }> &
  Readonly<{ problems: readonly [AskProblem, ...AskProblem[]] }>

type Dict = Readonly<Record<string, unknown>>
export const isDict = (value: unknown): value is Dict =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const hasOnly = (value: Dict, names: readonly string[]): boolean =>
  Object.keys(value).every(name => names.includes(name))

function partOf(value: unknown): ReadingPart | null {
  if (!isDict(value)) return null
  if (value['kind'] === 'text')
    return hasOnly(value, ['kind', 'text']) &&
      typeof value['text'] === 'string' &&
      /\S/u.test(value['text'])
      ? { kind: 'text', text: value['text'] }
      : null
  if (value['kind'] !== 'media' || !hasOnly(value, ['kind', 'ref'])) return null
  const ref = generationReference(value['ref'])
  return ref === null ? null : { kind: 'media', ref }
}

type Several<T> = readonly [T, ...T[]]

/** Every entry read, at least one; null where one is none. */
function severalOf<T>(value: unknown, read: (entry: unknown) => T | null): Several<T> | null {
  if (!Array.isArray(value)) return null
  const entries: T[] = []
  for (const entry of value) {
    const one = read(entry)
    if (one === null) return null
    entries.push(one)
  }
  const [first, ...rest] = entries
  return first === undefined ? null : [first, ...rest]
}

export const readingItemOf = (value: unknown): ReadingItem | null => severalOf(value, partOf)
export const readingItemsOf = (value: unknown): Several<ReadingItem> | null =>
  severalOf(value, readingItemOf)

const partGiven = (given: unknown): unknown =>
  typeof given === 'string' ? { kind: 'text', text: given } : { kind: 'media', ref: given }

/** An item as a caller writes it: a text, a content reference, or a list of those read together. */
export const itemGiven = (given: unknown): readonly unknown[] =>
  (Array.isArray(given) ? given : [given]).map(partGiven)

/** The media the items hold, in their order. */
export const mediaOf = (items: readonly ReadingItem[]): readonly ContentReference[] =>
  items.flatMap(item => item.flatMap(part => (part.kind === 'media' ? [part.ref] : [])))

/** What an item takes of a model beside text: a modality, or the media type of a file of none. */
function kindOf(part: ReadingPart): Readonly<{ modality: Modality | null; mediaType: string }> {
  if (part.kind === 'text') return { modality: 'text', mediaType: 'text/plain' }
  const judged = judgeMediaType(part.ref.mediaType)
  return 'ok' in judged ? judged.ok : { modality: null, mediaType: part.ref.mediaType }
}

/** A medium of no modality, as a PDF is. */
export const isFile = (part: ReadingPart): boolean =>
  part.kind === 'media' && kindOf(part).modality === null

export type ReadingTaken = Readonly<{
  input: readonly Modality[]
  fileTypes?: readonly string[]
  fuses?: true
}>

/** What a model does not take of an item. */
export function itemProblems(at: string, item: ReadingItem, taken: ReadingTaken): AskProblem[] {
  const accepted = [...taken.input, ...(taken.fileTypes ?? [])].join(', ')
  const parts = item.flatMap((part, index): AskProblem[] => {
    const { modality, mediaType } = kindOf(part)
    const takes =
      modality === null ? taken.fileTypes?.includes(mediaType) : taken.input.includes(modality)
    return takes === true
      ? []
      : [{ at: `${at}/${index}`, given: modality ?? mediaType, takes: `it takes ${accepted}` }]
  })
  return item.length === 1 || taken.fuses === true
    ? parts
    : [{ at, given: `${item.length} parts`, takes: 'it takes one part an item' }, ...parts]
}
