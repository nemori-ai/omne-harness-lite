import { judgeContentBlock } from '@omne-harness/content-block'
import type { ResultPart } from './call-surface.ts'
import type { RerankProfile } from './profile.ts'
import {
  hasOnly,
  isDict,
  itemProblems,
  readingItemOf,
  readingItemsOf,
  type AskProblem,
  type ReadingItem,
} from './reading-item.ts'
import type { ModelBlock } from './result.ts'
import type { Adoption } from './root.ts'

export type RerankAsk = Readonly<{
  query: ReadingItem
  documents: readonly [ReadingItem, ...ReadingItem[]]
  /** How many of the first to name; absent, all. */
  top?: string
  instructions?: string
}>

/** The documents by their place in the ask, the likeliest first. A score says who comes before whom in this one call, and nothing else. */
export type Ranking = readonly Readonly<{ document: number; score: number }>[]

export const RERANK_REPRESENTATION: Adoption = Object.freeze({
  owner: 'model-contract',
  name: 'rerank-call',
  revision: '1',
  digest: 'fbaa3233a88ab7ed49e682a60b15d9a080849efacde6c9ec34a377db46687505',
})

const POSITIVE = /^[1-9][0-9]{0,8}$/u
const isText = (value: unknown): value is string => typeof value === 'string' && /\S/u.test(value)

/** The ask as a caller may write it; null when it is none. */
export function judgeRerankAsk(value: unknown): RerankAsk | null {
  if (!isDict(value) || !hasOnly(value, ['query', 'documents', 'top', 'instructions'])) return null
  const query = readingItemOf(value['query'])
  const documents = readingItemsOf(value['documents'])
  const { top, instructions } = value
  if (query === null || documents === null) return null
  if (top !== undefined && !(typeof top === 'string' && POSITIVE.test(top))) return null
  if (instructions !== undefined && !isText(instructions)) return null
  return {
    query,
    documents,
    ...(top === undefined ? {} : { top }),
    ...(instructions === undefined ? {} : { instructions }),
  }
}

/** Every place of an ask the model does not take: none of it is dropped in silence, and none of it is sent. */
export function rerankProblems(profile: RerankProfile, ask: RerankAsk): readonly AskProblem[] {
  const { query, documents, top, instructions } = ask
  const problems: AskProblem[] = []
  if (documents.length > Number(profile.maxDocuments))
    problems.push({
      at: 'documents',
      given: `${documents.length} documents`,
      takes: `it takes at most ${profile.maxDocuments} a call`,
    })
  if (top !== undefined && Number(top) > documents.length)
    problems.push({ at: 'top', given: top, takes: `it takes 1 to ${documents.length}` })
  if (instructions !== undefined && profile.instructions !== true)
    problems.push({ at: 'instructions', given: 'instructions', takes: 'it takes none' })
  return [
    ...problems,
    ...itemProblems('query', query, { input: profile.query }),
    ...documents.flatMap((item, at) => itemProblems(`documents/${at}`, item, profile)),
  ]
}

const BLOCK = 'ranking'

/** The one block of a rerank result. */
export function rankingBlock(ranking: Ranking): ModelBlock {
  const judged = judgeContentBlock({
    kind: 'text',
    id: BLOCK,
    visibility: { toHuman: false, toModel: false },
    text: JSON.stringify(ranking),
  })
  if ('rejected' in judged) throw new TypeError('a ranking is one text block')
  return judged.ok
}

/** The ranking a settled result carries; null when the result is not one whole ranking. */
export function rankingOf(parts: readonly ResultPart[]): Ranking | null {
  const [part, ...more] = parts
  if (part?.kind !== 'sealed' || more.length > 0) return null
  const { block } = part
  if (block.kind !== 'text' || block.id !== BLOCK) return null
  const ranking: unknown = JSON.parse(block.text)
  return isRanking(ranking) ? ranking : null
}

const isRanking = (value: unknown): value is Ranking =>
  Array.isArray(value) &&
  value.every(
    each =>
      isDict(each) && typeof each['document'] === 'number' && typeof each['score'] === 'number',
  )
