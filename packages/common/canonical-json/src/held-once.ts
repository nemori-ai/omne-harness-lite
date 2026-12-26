/** One object for each content, named by its digest, for as long as anyone holds it. What is given must never change. */
export class HeldOnce {
  readonly #byDigest = new Map<string, WeakRef<object>>()
  readonly #members = new WeakSet<object>()
  readonly #gone = new FinalizationRegistry<string>(digest => {
    if (this.#byDigest.get(digest)?.deref() === undefined) this.#byDigest.delete(digest)
  })

  get size(): number {
    return this.#byDigest.size
  }

  has(value: object): boolean {
    return this.#members.has(value)
  }

  /** The object already held under the digest, else the given one, held from now on. */
  once<T extends object>(digest: string, made: T): T {
    const held = this.#byDigest.get(digest)?.deref()
    if (held !== undefined) return held as T
    this.#byDigest.set(digest, new WeakRef(made))
    this.#members.add(made)
    this.#gone.register(made, digest)
    return made
  }
}
