import { createHash, type Hash } from 'node:crypto'

/** One part of a text between its head and its tail. The caller keeps one key for one text. */
export type DigestPiece = Readonly<{ key: object; text: () => string }>

export type DigestText = Readonly<{ head: string; pieces: readonly DigestPiece[]; tail: string }>

class Progress {
  readonly #head: string
  readonly #keys: readonly object[]
  readonly #hash: Hash
  constructor(head: string, keys: readonly object[], hash: Hash) {
    this.#head = head
    this.#keys = keys
    this.#hash = hash
  }
  /** The pieces of a text this state has already taken, or -1 when it is not a start of it. */
  taken(text: DigestText): number {
    if (text.head !== this.#head || this.#keys.length > text.pieces.length) return -1
    for (let at = 0; at < this.#keys.length; at += 1)
      if (text.pieces[at]?.key !== this.#keys[at]) return -1
    return this.#keys.length
  }
  resumed(): Hash {
    return this.#hash.copy()
  }
}

/** Where the digest of a text stood after its head and its pieces; the caller keeps it. */
export type DigestState = Progress

export type Digested = Readonly<{ digest: string; state: DigestState }>

/**
 * The sha256 of the head, the pieces in order and the tail, as one text. Given the state of an
 * earlier text that this one starts with, only the pieces after it are read.
 */
export function digestText(
  text: DigestText,
  encoding: 'hex' | 'base64url',
  earlier: DigestState | null = null,
): Digested {
  const taken = earlier === null ? -1 : earlier.taken(text)
  const hash =
    earlier === null || taken === -1 ? createHash('sha256').update(text.head) : earlier.resumed()
  for (let at = Math.max(taken, 0); at < text.pieces.length; at += 1)
    hash.update(text.pieces[at]?.text() ?? '')
  const state = new Progress(
    text.head,
    text.pieces.map(piece => piece.key),
    hash.copy(),
  )
  return { digest: hash.update(text.tail).digest(encoding), state }
}
