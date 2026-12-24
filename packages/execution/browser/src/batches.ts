import type { PersonBatch } from './live.ts'

/** The last batch heard of a sender. */
export type HeardBatch = Pick<PersonBatch, 'by' | 'number'>

/** More windows than a person has at one tab; the one heard least lately is forgotten first. */
export const SENDERS_KEPT = 16

/** What was heard, with this batch; undefined for one that was heard before. Each sender counts by itself: another
 * that sends in between does not make a batch sent again a new one. */
export function heardWith(
  heard: readonly HeardBatch[],
  { by, number }: HeardBatch,
): readonly HeardBatch[] | undefined {
  const before = heard.find(each => each.by === by)
  if (before !== undefined && number <= before.number) return undefined
  return [{ by, number }, ...heard.filter(each => each.by !== by)].slice(0, SENDERS_KEPT)
}
