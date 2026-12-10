/** What the daemon knows of each worker by its answers. A worker serves once it said it accepts, and is
 *  silent when it accepted and then stopped answering: one that is still starting is neither. */
export class Liveness {
  readonly #last = new Map<number, number>()
  readonly #boundMs: number
  readonly #now: () => number

  constructor(boundMs: number, now: () => number) {
    this.#boundMs = boundMs
    this.#now = now
  }

  ready(slot: number): void {
    this.#last.set(slot, this.#now())
  }

  answered(slot: number): void {
    if (this.#last.has(slot)) this.#last.set(slot, this.#now())
  }

  fell(slot: number): void {
    this.#last.delete(slot)
  }

  live(slot: number): boolean {
    const at = this.#last.get(slot)
    return at !== undefined && this.#now() - at < this.#boundMs
  }

  silent(slot: number): boolean {
    const at = this.#last.get(slot)
    return at !== undefined && this.#now() - at >= this.#boundMs
  }
}
