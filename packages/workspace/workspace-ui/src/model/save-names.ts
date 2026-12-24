export type WriteName = Readonly<{ id: string; atMs: number }>

/** Names for what is sent to be saved. A name says when it was given, by the clock of the service once that is known to
 * be behind this one. A service that forgot the older ones tells from when on it knows them, and every name given
 * after that is a later one. */
export class SaveNames {
  readonly #now: () => number
  #forgottenMs = 0
  #aheadMs = 0

  constructor(now: () => number) {
    this.#now = now
  }

  next(): string {
    return `${String(Math.max(this.#now() - this.#aheadMs, this.#forgottenMs + 1))}.${crypto.randomUUID()}`
  }

  /** It is only that late at the service. */
  ahead(nowMs: number): void {
    this.#aheadMs = Math.max(0, this.#now() - nowMs)
  }

  forgot(afterMs: number): void {
    this.#forgottenMs = Math.max(this.#forgottenMs, afterMs)
  }
}

/** Of a name given here, or of what begins with one. */
export const writeNameOf = (id: string): WriteName => ({ id, atMs: Number.parseInt(id, 10) })
