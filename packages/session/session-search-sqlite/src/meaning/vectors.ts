import type { DatabaseSync } from 'node:sqlite'
import { packedBytes } from './packing.ts'

/** The vectors of one generation, held in memory while the thread lives: which rows were looked at, and their pieces. */
export type Vectors = Readonly<{
  has(id: number): boolean
  size(): number
  add(id: number, pieces: Uint8Array): void
  /** The rows that hold pieces: where the first of each lies, and how many there are. */
  each(visit: (id: number, packs: Uint8Array, from: number, count: number) => void): void
}>

/** Room is taken a stretch at a time and never moved: what is given back in odd sizes, the system does not take back. */
const STRETCH = 1024 * 1024

export function createVectors(dimensions: number): Vectors {
  const bytes = packedBytes(dimensions)
  const looked = new Set<number>()
  const held: { id: number; packs: Uint8Array; from: number; count: number }[] = []
  let packs = new Uint8Array(0)
  let used = 0
  return {
    has: id => looked.has(id),
    size: () => looked.size,
    add(id, pieces) {
      looked.add(id)
      if (pieces.length === 0) return
      if (used + pieces.length > packs.length) {
        packs = new Uint8Array(Math.max(STRETCH, pieces.length))
        used = 0
      }
      packs.set(pieces, used)
      held.push({ id, packs, from: used, count: pieces.length / bytes })
      used += pieces.length
    },
    each(visit) {
      for (const { id, packs: lie, from, count } of held) visit(id, lie, from, count)
    },
  }
}

export function loadVectors(db: DatabaseSync, dimensions: number): Vectors {
  const vectors = createVectors(dimensions)
  for (const row of db.prepare('SELECT id, pieces FROM vectors ORDER BY place').iterate())
    vectors.add(Number(row['id']), row['pieces'] as Uint8Array)
  return vectors
}
