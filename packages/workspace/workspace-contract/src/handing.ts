import type { LandingId, LineOfWork } from './copy-values.ts'
import type { Sorting, WordTaken } from './landed-service.ts'

/** Who takes out by hand what could not be taken out. `word`: the one that tells them of it, for as long as it is owed. Once it `isGoing` that line may have heard it. */
export type Handing = Readonly<{
  sorting: Sorting
  word: Readonly<{ id: string; isGoing: boolean }> | null
}>

/** `given`: a person named the line. `going`: that word is about to be said to it. `settled`: it was, or nobody can hear it. `round-ended`: of whoever is at it, with whether any of it is left in the source by then. */
export type HandingAct =
  | Readonly<{ act: 'given'; line: LineOfWork; word: string }>
  | Readonly<{ act: 'going'; line: LineOfWork; word: string }>
  | Readonly<{ act: 'settled'; taken: WordTaken; word: string }>
  | Readonly<{
      act: 'round-ended'
      line: LineOfWork
      isLeft: boolean
      /** The one it came by, where it came by one. */
      by: LandingId | null
      said: string
      atMs: number
    }>

const isAt = (sorting: Sorting, line: LineOfWork): boolean =>
  sorting.kind !== 'nobody' && sorting.line === line

/** Null: it stays as it is. Another word than the one on record is of an earlier choice, and changes nothing. */
export function onHanding(now: Handing, by: HandingAct): Handing | null {
  const { sorting, word } = now
  if (by.act === 'given') {
    if (sorting.kind === 'sorted' || (sorting.kind === 'asked' && sorting.line === by.line))
      return null
    return { sorting: { kind: 'asked', line: by.line }, word: { id: by.word, isGoing: false } }
  }
  if (by.act === 'round-ended') {
    const { line, isLeft, by: landing, said: reason, atMs } = by
    const mayHaveHeard = word === null || word.isGoing
    if (!isAt(sorting, line) || sorting.kind === 'sorted' || !mayHaveHeard) return null
    return isLeft
      ? { sorting: { kind: 'not-sorted', line, reason }, word }
      : { sorting: { kind: 'sorted', line, atMs, landing }, word }
  }
  if (word?.id !== by.word) return null
  if (by.act === 'going')
    return word.isGoing
      ? now
      : { sorting: { kind: 'asked', line: by.line }, word: { ...word, isGoing: true } }
  const { taken } = by
  if (taken.kind === 'nobody')
    return { sorting: sorting.kind === 'asked' ? { kind: 'nobody' } : sorting, word: null }
  // Its round may have ended before anybody came to note that it was told.
  const isThrough = word.isGoing && isAt(sorting, taken.line)
  return { sorting: isThrough ? sorting : { kind: 'asked', line: taken.line }, word: null }
}

/** Tried again it is by nobody while a line is at it, nor while a part of it is out: that part would be of no landing any more. Once all of it was taken out by hand there is no part. */
export const mayMoveAgain = (sorting: Sorting, isPartlyMoved: boolean): boolean =>
  sorting.kind === 'sorted' || (sorting.kind !== 'asked' && !isPartlyMoved)
