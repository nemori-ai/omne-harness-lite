import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type {
  IndexDocument,
  NearestRequest,
  SearchBlock,
  Snippet,
  Verdict,
} from '@omne-harness/session-search'
import { SNIPPET_WIDE } from '@omne-harness/session-search/judge'
import { docOf } from '../numbers.ts'
import { nearnessTo, packedBytes } from './packing.ts'
import { piecesOf } from './pieces.ts'
import type { TableModel } from './table-model.ts'
import type { Vectors } from './vectors.ts'

export type StoreNearestRequest = Omit<NearestRequest, 'tenant' | 'sessions'> &
  Readonly<{ tenant: string; sessions: readonly string[] | null }>
export type StoreNearest = readonly Readonly<{
  doc: string
  session: string
  position: string
  revision: string
  match: Verdict
}>[]

export type Held = Readonly<{
  index: DatabaseSync
  vectors: Vectors
  text: StatementSync
  row: StatementSync
}>

/** Rows read again and judged, for one that is wanted: some fall to the filters of the search. */
const JUDGED_FOR_ONE = 3

// What people and agents said. What a tool gave back is found by its words, and there is far more of it.
export const spokenIn = ({ kind, blocks }: IndexDocument): readonly SearchBlock[] =>
  kind === 'message.user' || kind === 'message.assistant'
    ? blocks.filter(({ part }) => part === 'words')
    : []

export const documentOf = ({ text }: Pick<Held, 'text'>, id: number): IndexDocument | null => {
  const held = text.get(id)?.['document']
  return held === undefined ? null : (JSON.parse(String(held)) as IndexDocument)
}

type Bounds = Pick<StoreNearestRequest, 'sessions' | 'window'>

/** The rows a search may find; null: any. */
function allowedIn({ index }: Held, { sessions, window }: Bounds): ReadonlySet<number> | null {
  if (sessions === null && window.from === null && window.to === null) return null
  const inSessions =
    sessions === null
      ? ''
      : ' AND session IN (SELECT ordinal FROM session WHERE id IN (SELECT value FROM json_each(?)))'
  const rows = index
    .prepare(`SELECT id FROM doc WHERE at >= ? AND at <= ?${inSessions}`)
    .all(
      window.from ?? 0,
      window.to ?? Number.MAX_SAFE_INTEGER,
      ...(sessions === null ? [] : [JSON.stringify(sessions)]),
    )
  return new Set(rows.map(row => Number(row['id'])))
}

function nearestIds(
  held: Held,
  model: TableModel,
  texts: readonly Float32Array[],
  request: StoreNearestRequest,
) {
  const allowed = allowedIn(held, request)
  const near = texts.map(nearnessTo)
  const bytes = packedBytes(model.dimensions)
  const found: { id: number; score: number }[] = []
  held.vectors.each((id, packs, first, count) => {
    if (allowed !== null && !allowed.has(id)) return
    let score = -Infinity
    for (let piece = 0; piece < count; piece += 1)
      for (const nearness of near) score = Math.max(score, nearness(packs, first + piece * bytes))
    found.push({ id, score })
  })
  return found.sort((left, right) => right.score - left.score || right.id - left.id)
}

/** The stretch of a block that comes nearest to one of the texts. */
function nearestStretch(
  { vectorOf }: TableModel,
  blocks: readonly SearchBlock[],
  texts: readonly Float32Array[],
) {
  let best: Readonly<{ block: SearchBlock; start: number; score: number }> | null = null
  for (const block of blocks)
    for (const { start, text } of piecesOf(block.text, { characters: SNIPPET_WIDE, most: 200 })) {
      const vector = vectorOf(text)
      for (const asked of texts) {
        const score = asked.reduce((sum, value, at) => sum + value * vector[at]!, 0)
        if (best === null || score > best.score) best = { block, start, score }
      }
    }
  return best
}

function verdictOf(
  model: TableModel,
  document: IndexDocument | null,
  texts: readonly Float32Array[],
  { spec }: StoreNearestRequest,
): Verdict | null {
  if (document === null || !spec.kinds.includes(document.kind)) return null
  if (spec.segment !== null && document.segment !== spec.segment) return null
  const blocks = spokenIn(document).filter(
    ({ part, toModel }) => spec.parts.includes(part) && (spec.modelReadable === 'any' || toModel),
  )
  const best = nearestStretch(model, blocks, texts)
  if (best === null) return null
  const { kind, segment } = document
  return { kind, part: best.block.part, segment, snippet: stretchAt(best.block.text, best.start) }
}

export function nearestIn(
  held: Held,
  model: TableModel,
  request: StoreNearestRequest,
): StoreNearest {
  const texts = request.texts
    .map(text => model.vectorOf(text))
    .filter(vector => vector.some(Boolean))
  if (texts.length === 0) return []
  const found: StoreNearest[number][] = []
  const { limit } = request
  for (const { id } of nearestIds(held, model, texts, request).slice(0, limit * JUDGED_FOR_ONE)) {
    if (found.length >= limit) break
    const match = verdictOf(model, documentOf(held, id), texts, request)
    const row = match === null ? undefined : held.row.get(id)
    if (match === null || row === undefined) continue
    found.push({
      doc: docOf(row['at'] as bigint, BigInt(id)),
      session: String(row['session']),
      position: String(row['position']),
      revision: String(row['revision']),
      match,
    })
  }
  return found
}

/** Nothing in it is marked: no word of it was looked for. */
function stretchAt(text: string, start: number): Snippet {
  const from = safeAt(text, start)
  return { before: '', match: '', after: text.slice(from, safeAt(text, from + SNIPPET_WIDE)) }
}

/** Not between the two halves of one character. */
function safeAt(text: string, at: number): number {
  const code = text.charCodeAt(at)
  return code >= 0xdc00 && code <= 0xdfff ? at + 1 : at
}
