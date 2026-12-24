import type { BigIntStats } from 'node:fs'

export type Told =
  | Readonly<{
      kind: 'saved'
      wrote: string
      over: string
      kept: string | null
      /** The file it took the place of, and when it had yet to look at it for the last time. */
      replaced: string
      lookingAtNs: number
    }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'heedless'; wrote: string; over: string }>
  | Readonly<{ kind: 'late'; wrote: string; over: string; into: string; atNs: number }>

/** A number of an inode is used again, its time of birth is not. */
export const fileId = ({ ino, birthtimeNs }: BigIntStats) => `${ino}:${birthtimeNs}`

/** Written into a file already replaced, and yet before the one that replaced it had its last look and answered. */
const inTime = (told: readonly Told[], late: Extract<Told, { kind: 'late' }>) =>
  told.some(
    each => each.kind === 'saved' && each.replaced === late.into && late.atNs < each.lookingAtNs,
  )

/** Every content has the same length, so that only its bytes tell one from another. */
export const contentOfLength = (value: string) => value.padEnd(64, '.')

/** `NothingLostSilently` of the model ContentSwap: what was written is there, was set aside, or was written over by
 *  one who had read it. What is left is lost without a word. */
export function lostSilently(told: readonly Told[], there: string): readonly string[] {
  const kept = new Set(told.flatMap(each => (each.kind === 'saved' ? (each.kept ?? []) : [])))
  const accounted = new Set([there, ...kept])
  const written: string[] = []
  for (const each of told) {
    if (each.kind === 'conflict') continue
    const isWritten = each.kind !== 'late' || inTime(told, each)
    if (isWritten) written.push(each.wrote)
    // Set aside, a late write came before the last look at the file: it is what wrote over the one before it.
    if (isWritten || kept.has(each.wrote)) accounted.add(each.over)
  }
  return written.filter(content => !accounted.has(content))
}
