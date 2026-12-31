import type { Embeddings } from './embedding-call.ts'
import { floatsOf } from './packed-vector.ts'

/** What an embedding says to a reader, who can do nothing with the numbers: how many items stand in which space, and which of them are nearest to each other. */
export type EmbeddingsShown = Readonly<{ space: string; dimensions: number; items: number }> &
  (
    | Readonly<{
        closest: readonly Readonly<{ items: readonly [number, number]; similarity: number }>[]
      }>
    | Readonly<{ vectorsOfEach: readonly number[] }>
  )
type Alike = Extract<EmbeddingsShown, { closest: unknown }>['closest'][number]

const CLOSEST = 10
const DIGITS = 4

function closestOf(vectors: readonly Float32Array[]): readonly Alike[] {
  const kept: Alike[] = []
  for (const [one, vector] of vectors.entries())
    for (let other = one + 1; other < vectors.length; other += 1) {
      const beside = vectors[other]!
      const similarity = vector.reduce((sum, value, at) => sum + value * beside[at]!, 0)
      if (kept.length === CLOSEST && similarity <= kept.at(-1)!.similarity) continue
      kept.push({ items: [one, other], similarity })
      kept.sort((left, right) => right.similarity - left.similarity)
      kept.splice(CLOSEST)
    }
  return kept.map(pair => ({ ...pair, similarity: Number(pair.similarity.toPrecision(DIGITS)) }))
}

function floats(packed: string): Float32Array {
  const read = floatsOf(packed)
  if (read === null) throw new TypeError('a vector of a kept result does not read')
  return read
}

export function embeddingsShown(embeddings: Embeddings): EmbeddingsShown {
  const { space, vectors } = embeddings
  const common = {
    space: space.name,
    dimensions: Number(space.dimensions),
    items: vectors.length,
  }
  return embeddings.form === 'many'
    ? { ...common, vectorsOfEach: embeddings.vectors.map(own => own.length) }
    : { ...common, closest: closestOf(embeddings.vectors.map(floats)) }
}
