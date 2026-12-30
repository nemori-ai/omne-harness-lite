import { judgeContentBlock } from '@omne-harness/content-block'
import type { ResultPart } from './call-surface.ts'
import type { EmbeddingProfile } from './profile.ts'
import {
  hasOnly,
  isDict,
  isFile,
  itemProblems,
  readingItemsOf,
  type AskProblem,
  type ReadingItem,
} from './reading-item.ts'
import type { ModelBlock } from './result.ts'
import type { Adoption } from './root.ts'

/** What the items are for: a model may place a query and what it looks for differently, in one space. */
export const EMBEDDING_PURPOSES = [
  'query',
  'document',
  'similarity',
  'classification',
  'clustering',
  'code-query',
  'code-document',
] as const
export type EmbeddingPurpose = (typeof EMBEDDING_PURPOSES)[number] | `x-${string}`
const OWN_PURPOSE = /^x-[a-z][a-z-]*$/u
export const isEmbeddingPurpose = (value: unknown): value is EmbeddingPurpose =>
  EMBEDDING_PURPOSES.some(purpose => purpose === value) ||
  (typeof value === 'string' && OWN_PURPOSE.test(value))

/** Single: one vector an item; many: one for each token of it. */
export const EMBEDDING_FORMS = ['single', 'many'] as const
export type EmbeddingForm = (typeof EMBEDDING_FORMS)[number]
const isEmbeddingForm = (value: unknown): value is EmbeddingForm =>
  EMBEDDING_FORMS.some(form => form === value)

export type EmbeddingAsk = Readonly<{
  items: readonly [ReadingItem, ...ReadingItem[]]
  purpose?: EmbeddingPurpose
  dimensions?: string
  /** How many items in a row are pieces of one document each, read with each other in view. */
  documents?: readonly string[]
  form?: EmbeddingForm
}>

/** What decides whether two vectors may be compared. */
export type EmbeddingSpace = Readonly<{ name: string; dimensions: string }>

/** A vector of unit length: its numbers as little-endian floats of 32 bits, in base64. */
export type PackedVector = string

export type Embeddings = Readonly<{ space: EmbeddingSpace }> &
  (
    | Readonly<{ form: 'single'; vectors: readonly PackedVector[] }>
    | Readonly<{ form: 'many'; vectors: readonly (readonly PackedVector[])[] }>
  )

export const EMBEDDING_REPRESENTATION: Adoption = Object.freeze({
  owner: 'model-contract',
  name: 'embedding-call',
  revision: '1',
  digest: '768853290595a5a4dc3fcde629e408d7e856ee5f9648d79e166cdb13dfa8022f',
})

const POSITIVE = /^[1-9][0-9]{0,8}$/u
const isPositive = (value: unknown): value is string =>
  typeof value === 'string' && POSITIVE.test(value)

/** The ask as a caller may write it; null when it is none. */
export function judgeEmbeddingAsk(value: unknown): EmbeddingAsk | null {
  if (!isDict(value) || !hasOnly(value, ['items', 'purpose', 'dimensions', 'documents', 'form']))
    return null
  const items = readingItemsOf(value['items'])
  if (items === null) return null
  const { purpose, dimensions, documents, form } = value
  if (purpose !== undefined && !isEmbeddingPurpose(purpose)) return null
  if (dimensions !== undefined && !isPositive(dimensions)) return null
  if (documents !== undefined && !partition(documents, items.length)) return null
  if (form !== undefined && !isEmbeddingForm(form)) return null
  return {
    items,
    ...(purpose === undefined ? {} : { purpose }),
    ...(dimensions === undefined ? {} : { dimensions }),
    ...(documents === undefined ? {} : { documents }),
    ...(form === undefined ? {} : { form }),
  }
}

/** Whether the counts share all the items out, in their order. */
function partition(counts: unknown, items: number): counts is readonly string[] {
  return (
    Array.isArray(counts) &&
    counts.every(isPositive) &&
    counts.reduce((sum, count) => sum + Number(count), 0) === items
  )
}

const FLOAT_BYTES = 4
/** The bytes one vector takes in a result. */
export const packedBytesOf = (dimensions: string): number =>
  Math.ceil((Number(dimensions) * FLOAT_BYTES) / 3) * 4

export const chosenDimensions = (profile: EmbeddingProfile, ask: EmbeddingAsk): string =>
  ask.dimensions ?? profile.dimensions[0]
export const chosenForm = (profile: EmbeddingProfile, ask: EmbeddingAsk): EmbeddingForm =>
  ask.form ?? profile.forms[0]

const listed = (names: readonly string[]): string =>
  names.length === 0 ? 'it takes none' : `it takes ${names.join(', ')}`

/** Every place of an ask the model does not take: none of it is dropped in silence, and none of it is sent. */
export function embeddingProblems(
  profile: EmbeddingProfile,
  ask: EmbeddingAsk,
  resultBytes: number,
): readonly AskProblem[] {
  const { items, purpose, documents } = ask
  const dimensions = chosenDimensions(profile, ask)
  const form = chosenForm(profile, ask)
  const problems: AskProblem[] = []
  if (purpose === undefined ? profile.needsPurpose === true : !profile.purposes.includes(purpose))
    problems.push({ at: 'purpose', given: purpose ?? 'none', takes: listed(profile.purposes) })
  if (!profile.dimensions.includes(dimensions))
    problems.push({ at: 'dimensions', given: dimensions, takes: listed(profile.dimensions) })
  if (!profile.forms.includes(form))
    problems.push({ at: 'form', given: form, takes: listed(profile.forms) })
  const ofDocuments = { none: 0, one: 1, several: Infinity }[profile.documents ?? 'none']
  if (documents !== undefined && documents.length > ofDocuments)
    problems.push({
      at: 'documents',
      given: `pieces of ${documents.length}`,
      takes: ofDocuments === 0 ? listed([]) : 'it takes pieces of one a call',
    })
  if (profile.filesAlone === true && items.length > 1 && items.some(item => item.some(isFile)))
    problems.push({
      at: 'items',
      given: `${items.length} items, one of them a file`,
      takes: 'it takes a file in a call by itself',
    })
  const media = items.filter(item => item.some(part => part.kind === 'media')).length
  if (profile.textApart === true && media > 0 && media < items.length)
    problems.push({
      at: 'items',
      given: `${items.length} items, ${media} of them media`,
      takes: 'it takes texts and media in calls apart',
    })
  const room = Math.floor(resultBytes / (packedBytesOf(dimensions) + 3))
  const most = Math.min(Number(profile.maxItems), form === 'many' ? Infinity : room)
  if (items.length > most)
    problems.push({
      at: 'items',
      given: `${items.length} items`,
      takes: `it takes at most ${most} a call at ${dimensions} dimensions`,
    })
  return [...problems, ...items.flatMap((item, at) => itemProblems(`items/${at}`, item, profile))]
}

const BLOCK = 'embeddings'

/** The one block of an embedding result. */
export function embeddingsBlock(embeddings: Embeddings): ModelBlock {
  const judged = judgeContentBlock({
    kind: 'text',
    id: BLOCK,
    visibility: { toHuman: false, toModel: false },
    text: JSON.stringify(embeddings),
  })
  if ('rejected' in judged) throw new TypeError('the vectors of an embedding are one text block')
  return judged.ok
}

/** The vectors a settled result carries; null when the result is not one whole block of them. */
export function embeddingsOf(parts: readonly ResultPart[]): Embeddings | null {
  const [part, ...more] = parts
  if (part?.kind !== 'sealed' || more.length > 0) return null
  const { block } = part
  if (block.kind !== 'text' || block.id !== BLOCK) return null
  const embeddings: unknown = JSON.parse(block.text)
  return isEmbeddings(embeddings) ? embeddings : null
}

function isEmbeddings(value: unknown): value is Embeddings {
  if (!isDict(value) || !isDict(value['space']) || !Array.isArray(value['vectors'])) return false
  const { name, dimensions } = value['space']
  return typeof name === 'string' && isPositive(dimensions) && isEmbeddingForm(value['form'])
}
