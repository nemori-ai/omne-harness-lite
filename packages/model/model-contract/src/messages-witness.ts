import type { MessageId } from '@omne-harness/message'
import { equalityDigest } from './equality-digest.ts'

/** The messages a request carried, told without listing them: how many, and a digest of their identities in order. */
export type MessagesWitness = Readonly<{ count: number; digest: string }>

export function messagesWitness(ids: readonly MessageId[]): MessagesWitness {
  return Object.freeze({ count: ids.length, digest: equalityDigest(ids.join('\n')) })
}

/** The first of `ids` that the witness tells of; null when they are not the messages it was made from. */
export function witnessed(
  witness: MessagesWitness,
  ids: readonly MessageId[],
): readonly MessageId[] | null {
  const { count } = witness
  if (!Number.isSafeInteger(count) || count < 0 || count > ids.length) return null
  const covered = ids.slice(0, count)
  return messagesWitness(covered).digest === witness.digest ? covered : null
}
