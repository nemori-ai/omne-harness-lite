import {
  embeddingsOf,
  floatsOf,
  rankingOf,
  type Embeddings,
  type Ranking,
  type ResultPart,
} from '@omne-harness/model-contract'

/** The commands whose result is numbers about what was given, and no words. */
export type ReadingCommand = 'embed' | 'rerank'
export const isReading = (purpose: string): purpose is ReadingCommand =>
  purpose === 'embed' || purpose === 'rerank'

/** What a reader is told of a result, and the numbers a program gets of it. */
export type Told = Readonly<{
  shown: Readonly<Record<string, unknown>>
  numbers: Readonly<Record<string, unknown>>
}>

const CLOSEST = 10
const rounded = (value: number, digits: number): number => Number(value.toPrecision(digits))

function numbersOf(packed: string): readonly number[] {
  const floats = floatsOf(packed)
  if (floats === null) throw new TypeError('a vector of a kept result does not read')
  return [...floats]
}

const dot = (one: readonly number[], other: readonly number[]): number =>
  one.reduce((sum, value, at) => sum + value * (other[at] ?? 0), 0)

/** The pairs of items nearest to each other: what of the vectors says anything to a reader. */
function closestOf(vectors: readonly (readonly number[])[]) {
  const kept: { items: readonly [number, number]; similarity: number }[] = []
  for (const [one, vector] of vectors.entries())
    for (let other = one + 1; other < vectors.length; other += 1) {
      const similarity = dot(vector, vectors[other] ?? [])
      if (kept.length === CLOSEST && similarity <= (kept.at(-1)?.similarity ?? 0)) continue
      kept.push({ items: [one, other], similarity })
      kept.sort((left, right) => right.similarity - left.similarity)
      kept.splice(CLOSEST)
    }
  return kept.map(pair => ({ ...pair, similarity: rounded(pair.similarity, 4) }))
}

function embedded({ space, ...result }: Embeddings): Told {
  const common = { space: space.name, dimensions: Number(space.dimensions) }
  if (result.form === 'many') {
    const vectors = result.vectors.map(own => own.map(numbersOf))
    return {
      shown: { ...common, items: vectors.length, vectorsOfEach: vectors.map(own => own.length) },
      numbers: { ...common, vectors: vectors.map(own => own.map(shortened)) },
    }
  }
  const vectors = result.vectors.map(numbersOf)
  return {
    shown: { ...common, items: vectors.length, closest: closestOf(vectors) },
    numbers: { ...common, vectors: vectors.map(shortened) },
  }
}
const ENOUGH_DIGITS = [6, 7, 8]
const ALL_DIGITS = 9
/** The shortest number that is the same float of four bytes: no program pays for digits that say nothing. */
const shortest = (float: number): number =>
  rounded(
    float,
    ENOUGH_DIGITS.find(digits => Math.fround(rounded(float, digits)) === float) ?? ALL_DIGITS,
  )
const shortened = (vector: readonly number[]) => vector.map(shortest)

const ranked = (ranking: Ranking): Told => ({ shown: { ranking }, numbers: { ranking } })

/** What a kept result says; undefined when it is not one of the command. */
export function readingOf(purpose: ReadingCommand, content: string): Told | undefined {
  try {
    const kept: unknown = JSON.parse(content)
    return purpose === 'embed' ? embedded(kept as Embeddings) : ranked(kept as Ranking)
  } catch {
    return undefined
  }
}

/** The result as it is kept for the call that waits for it; undefined: it cannot be read. */
export function keptReading(
  purpose: ReadingCommand,
  parts: readonly ResultPart[],
): string | undefined {
  const read = purpose === 'embed' ? embeddingsOf(parts) : rankingOf(parts)
  return read === null ? undefined : JSON.stringify(read)
}
