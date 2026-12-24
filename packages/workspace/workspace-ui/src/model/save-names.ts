export type WriteName = Readonly<{ id: string; atMs: number }>

/** Names for what is sent to be saved. A name says when it was given: a service that forgot the older ones tells from
 * when on it knows them, and every name given after that is a later one. */
export class SaveNames {
  readonly #now: () => number
  #forgottenMs = 0

  constructor(now: () => number) {
    this.#now = now
  }

  next(): string {
    return `${String(Math.max(this.#now(), this.#forgottenMs + 1))}.${crypto.randomUUID()}`
  }

  forgot(afterMs: number): void {
    this.#forgottenMs = Math.max(this.#forgottenMs, afterMs)
  }
}

/** Of a name given here, or of what begins with one. */
export const writeNameOf = (id: string): WriteName => ({ id, atMs: Number.parseInt(id, 10) })
