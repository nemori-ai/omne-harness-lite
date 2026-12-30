import type { DatabaseSync } from 'node:sqlite'
import { packedBytes } from './packing.ts'

/** The vectors of one generation, held in memory while the thread lives: which rows were looked at, and their pieces. */
export type Vectors = Readonly<{
  has(id: number): boolean
  size(): number
  add(id: number, pieces: Uint8Array): void
  /** The rows that hold pieces, each with where its first lies and how many there are. */
  each(visit: (id: number, from: number, count: number) => void): void
  packs(): Uint8Array
}>

export function createVectors(dimensions: number): Vectors {
  const bytes = packedBytes(dimensions)
  const looked = new Set<number>()
  const held: { id: number; from: number; count: number }[] = []
  let packs = new Uint8Array(bytes * 1024)
  let used = 0
  return {
    has: id => looked.has(id),
    size: () => looked.size,
    add(id, pieces) {
      looked.add(id)
      if (pieces.length === 0) return
      if (used + pieces.length > packs.length) {
        const wider = new Uint8Array(Math.max(packs.length * 2, used + pieces.length))
        wider.set(packs.subarray(0, used))
        packs = wider
      }
      packs.set(pieces, used)
      held.push({ id, from: used, count: pieces.length / bytes })
      used += pieces.length
    },
    each(visit) {
      for (const { id, from, count } of held) visit(id, from, count)
    },
    packs: () => packs,
  }
}

export function loadVectors(db: DatabaseSync, dimensions: number): Vectors {
  const vectors = createVectors(dimensions)
  for (const row of db.prepare('SELECT id, pieces FROM vectors ORDER BY id').iterate())
    vectors.add(Number(row['id']), row['pieces'] as Uint8Array)
  return vectors
}
