import {
  embeddingsOf,
  embeddingsShown,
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

const rounded = (value: number, digits: number): number => Number(value.toPrecision(digits))

function numbersOf(packed: string): readonly number[] {
  const floats = floatsOf(packed)
  if (floats === null) throw new TypeError('a vector of a kept result does not read')
  return [...floats].map(shortest)
}

function embedded(embeddings: Embeddings): Told {
  const { name: space, dimensions } = embeddings.space
  const vectors =
    embeddings.form === 'many'
      ? embeddings.vectors.map(own => own.map(numbersOf))
      : embeddings.vectors.map(numbersOf)
  return {
    shown: embeddingsShown(embeddings),
    numbers: { space, dimensions: Number(dimensions), vectors },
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
