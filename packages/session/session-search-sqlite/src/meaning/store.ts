import { existsSync } from 'node:fs'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { IndexDocument } from '@omne-harness/session-search'
import { directoryOf, fileOf, pointerOf } from '../files.ts'
import { dropLeftVectors, dropVectors, openVectors } from './file.ts'
import {
  documentOf,
  nearestIn,
  spokenIn,
  type Held,
  type StoreNearest,
  type StoreNearestRequest,
} from './nearest.ts'
import { packed, packedBytes } from './packing.ts'
import { piecesOf, type PieceLimits } from './pieces.ts'
import { openTableModel, type TableModel } from './table-model.ts'
import { loadVectors } from './vectors.ts'

export type MeaningOptions = Readonly<{
  root: string
  /** Where the files of the model lie, and the name the vectors made with it go by. */
  model: Readonly<{ directory: string; name: string }>
  pieces: PieceLimits
}>

const LAYOUT = 2

type Opened = Held &
  Readonly<{ generation: number; db: DatabaseSync; add: StatementSync }> & {
    /** Rows from this id up were walked over: the next stretch goes on below them. */
    below: number
  }

const nowMs = (): number =>
  /* wall-clock: operation-timing -- How long a stretch of work ran; compared with itself only. */ performance.now()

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
    const opened: Opened = {
      generation,
      below: Number.MAX_SAFE_INTEGER,
      index,
      db,
      vectors: loadVectors(db, model().dimensions),
      add: db.prepare('INSERT INTO vectors (id, pieces) VALUES (?, ?)'),
      text: index.prepare('SELECT document FROM text WHERE id = ?'),
      row: index.prepare(
        'SELECT d.at AS at, d.position AS position, d.revision AS revision, s.id AS session FROM doc d JOIN session s ON s.ordinal = d.session WHERE d.id = ?',
      ),
    }
    opened.row.setReadBigInts(true)
    open.set(tenant, opened)
    return opened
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
    const until = nowMs() + forMs
    let stopped = false
    db.exec('BEGIN IMMEDIATE')
    try {
      const older = index.prepare('SELECT id FROM doc WHERE id < ? ORDER BY id DESC')
      for (const row of older.iterate(opened.below)) {
        const id = Number(row['id'])
        opened.below = id
        if (vectors.has(id)) continue
        const packs = packsOf(documentOf(opened, id))
        add.run(id, packs)
        vectors.add(id, packs)
        left -= 1
        stopped = left > 0 && nowMs() >= until
        if (left <= 0 || stopped) break
      }
      // At the oldest, what is left was written meanwhile: the next stretch begins at the newest again.
      if (!stopped) opened.below = Number.MAX_SAFE_INTEGER
      db.exec('COMMIT')
    } catch (cause) {
      db.exec('ROLLBACK')
      // What was taken into memory may not lie in the file.
      close(tenant)
      throw cause
    }
    return Math.max(0, left)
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
      return nearestIn(opened, model(), request)
    },
    close(): void {
      for (const tenant of open.keys()) close(tenant)
    },
  }
}

export type MeaningStore = ReturnType<typeof createMeaningStore>
