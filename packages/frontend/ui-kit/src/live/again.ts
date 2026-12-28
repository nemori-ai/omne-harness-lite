export type Schedule = (delayMs: number, run: () => void) => () => void

export const timeout: Schedule = (delayMs, run) => {
  const handle = setTimeout(run, delayMs)
  return () => clearTimeout(handle)
}

const LONGEST_MS = 30_000

export class Again {
  #nextMs: number
  #waiting: Readonly<{ run: () => void; cancel: () => void }> | undefined
  readonly #firstMs: number
  readonly #schedule: Schedule

  constructor(firstMs: number, schedule: Schedule) {
    this.#nextMs = this.#firstMs = firstMs
    this.#schedule = schedule
  }

  later(run: () => void): void {
    const due = () => {
      if (this.#waiting !== waiting) return
      this.#waiting = undefined
      run()
    }
    const waiting = { run, cancel: this.#schedule(this.#nextMs, due) }
    this.#waiting = waiting
    this.#nextMs = Math.min(this.#nextMs * 2, LONGEST_MS)
  }
  now(): void {
    const waiting = this.#waiting
    this.stop()
    waiting?.run()
  }
  came(): void {
    this.#nextMs = this.#firstMs
  }
  stop(): void {
    this.#waiting?.cancel()
    this.#waiting = undefined
    this.came()
  }
}
