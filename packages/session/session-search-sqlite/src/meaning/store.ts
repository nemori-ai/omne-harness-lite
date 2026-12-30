import { existsSync } from 'node:fs'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import {
  SNIPPET_WIDE,
  type IndexDocument,
  type NearestRequest,
  type SearchBlock,
  type Snippet,
  type Verdict,
} from '@omne-harness/session-search'
import { directoryOf, fileOf, pointerOf } from '../files.ts'
import { docOf } from '../numbers.ts'
import { dropLeftVectors, dropVectors, openVectors } from './file.ts'
import { nearnessTo, packed, packedBytes } from './packing.ts'
import { piecesOf, type PieceLimits } from './pieces.ts'
import { openTableModel, type TableModel } from './table-model.ts'
import { loadVectors, type Vectors } from './vectors.ts'

export type MeaningOptions = Readonly<{
  root: string
  /** Where the files of the model lie, and the name the vectors made with it go by. */
  model: Readonly<{ directory: string; name: string }>
  pieces: PieceLimits
}>

export type StoreNearestRequest = Omit<NearestRequest, 'tenant' | 'sessions'> &
  Readonly<{ tenant: string; sessions: readonly string[] | null }>
export type StoreNearest = readonly Readonly<{
  doc: string
  session: string
  position: string
  revision: string
  match: Verdict
}>[]

const LAYOUT = 1
// What people and agents said. What a tool gave back is found by its words, and there is far more of it.
const SPOKEN: ReadonlySet<string> = new Set(['message.user', 'message.assistant'])
/** Rows read again and judged, for one that is wanted: some fall to the filters of the search. */
const JUDGED_FOR_ONE = 3

type Opened = Readonly<{
  generation: number
  index: DatabaseSync
  db: DatabaseSync
  vectors: Vectors
  add: StatementSync
  text: StatementSync
  row: StatementSync
}>

const spokenIn = (document: IndexDocument): readonly SearchBlock[] =>
  SPOKEN.has(document.kind) ? document.blocks.filter(({ part }) => part === 'words') : []

/** The synchronous half of the search by meaning: one instance lives in one thread, and only reads the index. */
export function createMeaningStore({ root, model: from, pieces: limits }: MeaningOptions) {
  let loaded: TableModel | null = null
  const model = () => (loaded ??= openTableModel(from.directory))
  const open = new Map<string, Opened>()

  function close(tenant: string): void {
    const held = open.get(tenant)
    open.delete(tenant)
    held?.index.close()
    held?.db.close()
  }

  function openedOf(tenant: string): Opened | null {
    const directory = directoryOf(root, tenant)
    const generation = pointerOf(directory)?.generation
    const held = open.get(tenant)
    if (held !== undefined && held.generation === generation) return held
    close(tenant)
    if (generation === undefined || !existsSync(fileOf(directory, generation))) return null
    dropLeftVectors(directory)
    const made = { model: `${from.name} ${JSON.stringify(limits)}`, layout: LAYOUT }
    const db = openVectors(directory, generation, made)
    const index = new DatabaseSync(fileOf(directory, generation), { readOnly: true })
    const opened = {
      generation,
      index,
      db,
      vectors: loadVectors(db, model().dimensions),
      add: db.prepare('INSERT OR REPLACE INTO vectors (id, pieces) VALUES (?, ?)'),
      text: index.prepare('SELECT document FROM text WHERE id = ?'),
      row: index.prepare(
        'SELECT d.at AS at, d.position AS position, d.revision AS revision, s.id AS session FROM doc d JOIN session s ON s.ordinal = d.session WHERE d.id = ?',
      ),
    }
    opened.row.setReadBigInts(true)
    open.set(tenant, opened)
    return opened
  }

  const documentOf = ({ text }: Opened, id: number): IndexDocument | null => {
    const held = text.get(id)?.['document']
    return held === undefined ? null : (JSON.parse(String(held)) as IndexDocument)
  }

  function packsOf(document: IndexDocument | null): Uint8Array {
    const texts =
      document === null ? [] : spokenIn(document).flatMap(({ text }) => piecesOf(text, limits))
    const { dimensions, vectorOf } = model()
    const bytes = packedBytes(dimensions)
    const kept = texts.slice(0, limits.most)
    const packs = new Uint8Array(kept.length * bytes)
    for (const [at, piece] of kept.entries()) packs.set(packed(vectorOf(piece.text)), at * bytes)
    return packs
  }

  const countOf = ({ index }: Opened) =>
    Number(index.prepare('SELECT count(*) AS n FROM doc').get()!['n'])

  /** Takes in rows of the index not looked at yet, the newest first, for about so long. How many are left. */
  function catchUp(tenant: string, forMs: number): number {
    const opened = openedOf(tenant)
    if (opened === null) return 0
    const { db, index, vectors, add } = opened
    let left = countOf(opened) - vectors.size()
    if (left <= 0) return 0
    const until = performance.now() + forMs
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const row of index.prepare('SELECT id FROM doc ORDER BY id DESC').iterate()) {
        const id = Number(row['id'])
        if (vectors.has(id)) continue
        const packs = packsOf(documentOf(opened, id))
        add.run(id, packs)
        vectors.add(id, packs)
        left -= 1
        if (left <= 0 || performance.now() >= until) break
      }
      db.exec('COMMIT')
    } catch (cause) {
      db.exec('ROLLBACK')
      // What was taken into memory may not lie in the file.
      close(tenant)
      throw cause
    }
    return Math.max(0, left)
  }

  type Bounds = Pick<StoreNearestRequest, 'sessions' | 'window'>

  /** The rows a search may find; null: any. */
  function allowedIn({ index }: Opened, { sessions, window }: Bounds): ReadonlySet<number> | null {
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
    opened: Opened,
    texts: readonly Float32Array[],
    request: StoreNearestRequest,
  ) {
    const allowed = allowedIn(opened, request)
    const near = texts.map(nearnessTo)
    const packs = opened.vectors.packs()
    const bytes = packedBytes(model().dimensions)
    const found: { id: number; score: number }[] = []
    opened.vectors.each((id, first, count) => {
      if (allowed !== null && !allowed.has(id)) return
      let score = -Infinity
      for (let piece = 0; piece < count; piece += 1)
        for (const nearness of near) score = Math.max(score, nearness(packs, first + piece * bytes))
      found.push({ id, score })
    })
    return found.sort((left, right) => right.score - left.score || right.id - left.id)
  }

  /** The stretch of a block that comes nearest to one of the texts. */
  function nearestStretch(blocks: readonly SearchBlock[], texts: readonly Float32Array[]) {
    let best: Readonly<{ block: SearchBlock; start: number; score: number }> | null = null
    for (const block of blocks)
      for (const { start, text } of piecesOf(block.text, { characters: SNIPPET_WIDE, most: 200 })) {
        const vector = model().vectorOf(text)
        for (const asked of texts) {
          const score = asked.reduce((sum, value, at) => sum + value * vector[at]!, 0)
          if (best === null || score > best.score) best = { block, start, score }
        }
      }
    return best
  }

  function verdictOf(
    document: IndexDocument | null,
    texts: readonly Float32Array[],
    { spec }: StoreNearestRequest,
  ): Verdict | null {
    if (document === null || !spec.kinds.includes(document.kind)) return null
    if (spec.segment !== null && document.segment !== spec.segment) return null
    const blocks = spokenIn(document).filter(
      ({ part, toModel }) => spec.parts.includes(part) && (spec.modelReadable === 'any' || toModel),
    )
    const best = nearestStretch(blocks, texts)
    if (best === null) return null
    const { kind, segment } = document
    return { kind, part: best.block.part, segment, snippet: stretchAt(best.block.text, best.start) }
  }

  return {
    catchUp,
    /** Drops what is held of a tenant, in memory and on the disk. */
    drop(tenant: string): void {
      close(tenant)
      dropVectors(directoryOf(root, tenant))
    },
    nearest(request: StoreNearestRequest): StoreNearest {
      const opened = openedOf(request.tenant)
      if (opened === null || opened.generation !== request.generation) return []
      const texts = request.texts
        .map(text => model().vectorOf(text))
        .filter(vector => vector.some(Boolean))
      if (texts.length === 0) return []
      const found: StoreNearest[number][] = []
      const { limit } = request
      for (const { id } of nearestIds(opened, texts, request).slice(0, limit * JUDGED_FOR_ONE)) {
        if (found.length >= limit) break
        const match = verdictOf(documentOf(opened, id), texts, request)
        const row = match === null ? undefined : opened.row.get(id)
        if (match === null || row === undefined) continue
        const [session, position, revision] = [
          row['session'],
          row['position'],
          row['revision'],
        ].map(String) as [string, string, string]
        found.push({
          doc: docOf(row['at'] as bigint, BigInt(id)),
          session,
          position,
          revision,
          match,
        })
      }
      return found
    },
    close(): void {
      for (const tenant of [...open.keys()]) close(tenant)
    },
  }
}

export type MeaningStore = ReturnType<typeof createMeaningStore>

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
