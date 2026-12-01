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
  resume(text: DigestText): Readonly<{ hash: Hash; from: number }> | null {
    if (text.head !== this.#head) return null
    for (const [at, key] of this.#keys.entries()) if (text.pieces[at]?.key !== key) return null
    return { hash: this.#hash.copy(), from: this.#keys.length }
  }
}

export type DigestState = Progress

export type Digested = Readonly<{ digest: string; state: DigestState }>

export function digestText(
  text: DigestText,
  encoding: 'hex' | 'base64url',
  earlier: DigestState | null = null,
): Digested {
  const { hash, from } = earlier?.resume(text) ?? {
    hash: createHash('sha256').update(text.head),
    from: 0,
  }
  for (const piece of text.pieces.slice(from)) hash.update(piece.text())
  const state = new Progress(
    text.head,
    text.pieces.map(piece => piece.key),
    hash.copy(),
  )
  return { digest: hash.update(text.tail).digest(encoding), state }
}
