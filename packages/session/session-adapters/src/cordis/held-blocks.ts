/** The content blocks of a session by row digest. A rebuild goes through what came since the last one, not through
 *  all that an execution ever named: `loose` may still leave, `unread` is not parsed yet. */
export class HeldBlocks extends Map<string, string> {
  readonly #loose = new Set<string>()
  readonly #unread = new Set<string>()
  // How many of the blocks a growing record names are known to be here: what it names does not leave before it.
  #fetched = new WeakMap<object, number>()

  override set(row: string, payload: string): this {
    if (!this.has(row)) {
      this.#loose.add(row)
      this.#unread.add(row)
    }
    return super.set(row, payload)
  }

  override delete(row: string): boolean {
    this.#loose.delete(row)
    this.#unread.delete(row)
    return super.delete(row)
  }

  override clear(): void {
    this.#loose.clear()
    this.#unread.clear()
    super.clear()
  }

  loose(): readonly string[] {
    return [...this.#loose]
  }

  stays(row: string): void {
    this.#loose.delete(row)
  }

  /** A record that named blocks is gone: any of them may leave now. */
  loosen(): void {
    this.#fetched = new WeakMap()
    for (const row of this.keys()) this.#loose.add(row)
  }

  /** Gives each block that came since to `read`; one it throws at is given again. */
  readNew(read: (row: string, payload: string) => void): void {
    for (const row of this.#unread) {
      read(row, this.get(row)!)
      this.#unread.delete(row)
    }
  }

  fetchedOf(record: object): number {
    return this.#fetched.get(record) ?? 0
  }

  fetched(record: object, through: number): void {
    this.#fetched.set(record, through)
  }
}
