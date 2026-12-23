import type { Line } from './log.ts'

export type Box = readonly [x: number, y: number, width: number, height: number]

/** What the window says one of its controls holds. */
export type Told = Readonly<{
  id: string
  kind: string
  name: string
  value: string
  box: Box
  /** The words a person reads on it. */
  shown?: string
  /** For one of a pair: which of the two numbers read off the pixels grows with its value. */
  measure?: 'ink' | 'right'
}>

export type Untrue = Readonly<{ id: string; why: string }>

const wordsOf = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

const inside = ([x, y, width, height]: Box, [left, top, wide, high]: Box): boolean => {
  const [middle, centre] = [left + wide / 2, top + high / 2]
  return middle >= x && middle <= x + width && centre >= y && centre <= y + height
}

/** Where the window and its picture disagree. The picture was read by somebody who knows nothing of the window. */
export function untrueOf(told: readonly Told[], picture: readonly Line[]): readonly Untrue[] {
  const words = picture
    .filter(line => line.kind === 'words')
    .flatMap(line => line['words'] as readonly Readonly<{ text: string; box: Box }>[])
  const drawn = new Map(
    picture.filter(line => line.kind === 'drawn').map(line => [String(line['id']), line]),
  )
  const unread = told.flatMap(({ id, box, shown }) => {
    if (shown === undefined) return []
    const read = words.filter(word => inside(box, word.box)).map(word => wordsOf(word.text))
    return read.some(text => text.includes(wordsOf(shown)))
      ? []
      : [{ id, why: `says "${shown}", the picture reads "${read.join(' ')}"` }]
  })
  return [...unread, ...pairsOf(told).flatMap(pair => misplaced(pair, drawn))]
}

function pairsOf(told: readonly Told[]): readonly (readonly [Told, Told])[] {
  const measured = told.filter(one => one.measure !== undefined)
  return measured.flatMap((one, at) =>
    measured
      .slice(at + 1)
      .filter(other => other.kind === one.kind)
      .map(other => [one, other] as const),
  )
}

function misplaced(
  [one, other]: readonly [Told, Told],
  drawn: ReadonlyMap<string, Line>,
): readonly Untrue[] {
  const measure = one.measure!
  const [first, second] = [drawn.get(one.id)?.[measure], drawn.get(other.id)?.[measure]]
  if (typeof first !== 'number' || typeof second !== 'number')
    return [{ id: one.id, why: `no pixels were read for ${one.id} and ${other.id}` }]
  const agrees = Math.sign(Number(one.value) - Number(other.value)) === Math.sign(first - second)
  const why = `says ${one.value} beside ${other.id} at ${other.value}, the pixels say ${first.toFixed(3)} and ${second.toFixed(3)}`
  return agrees ? [] : [{ id: one.id, why }]
}
