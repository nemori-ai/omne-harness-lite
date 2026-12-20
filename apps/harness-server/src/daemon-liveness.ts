/** A tick that comes more than this many ticks after the one before it is late: the daemon itself was held up. */
const LATE_AFTER_TICKS = 2

type Beat = { heard: boolean; probed: boolean; misses: number }

/** A worker serves from the moment it accepts until judged stopped: the limit of on-time ticks passed with no
 *  message after a heartbeat went out. Any message clears the count; a late tick does not add to it. */
export class Liveness {
  readonly #beats = new Map<number, Beat>()
  readonly #judged = new Set<number>()
  readonly #rule: Readonly<{ everyMs: number; unanswered: number }>
  readonly #now: () => number
  #lastTick: number

  constructor(rule: Readonly<{ everyMs: number; unanswered: number }>, now: () => number) {
    this.#rule = rule
    this.#now = now
    this.#lastTick = now()
  }

  ready(slot: number): void {
    this.#judged.delete(slot)
    this.#beats.set(slot, { heard: false, probed: false, misses: 0 })
  }

  answered(slot: number): void {
    const beat = this.#beats.get(slot)
    if (beat !== undefined) beat.heard = true
  }

  fell(slot: number): void {
    this.#beats.delete(slot)
    this.#judged.delete(slot)
  }

  serves(slot: number): boolean {
    return this.#beats.has(slot) && !this.#judged.has(slot)
  }

  /** One tick: a heartbeat goes to every worker that serves; gives the ones judged stopped at this tick. */
  tick(): readonly number[] {
    const now = this.#now()
    const onTime = now - this.#lastTick <= LATE_AFTER_TICKS * this.#rule.everyMs
    this.#lastTick = now
    const stopped: number[] = []
    for (const [slot, beat] of this.#beats) {
      if (this.#judged.has(slot)) continue
      if (beat.heard) beat.misses = 0
      else if (beat.probed && onTime) beat.misses += 1
      beat.heard = false
      beat.probed = true
      if (beat.misses < this.#rule.unanswered) continue
      this.#judged.add(slot)
      stopped.push(slot)
    }
    return stopped
  }
}
