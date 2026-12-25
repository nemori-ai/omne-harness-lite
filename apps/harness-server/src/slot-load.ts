/** Beats a call that was sent counts for while its worker has not said what became of it. */
const SENT_BEATS = 2

type Sent = { readonly slot: number; beats: number }

/** How many sessions run on each slot: what the workers say, and the calls sent there they have not spoken of yet. */
export class SlotLoad {
  readonly #running = new Map<number, Set<string>>()
  readonly #sent = new Map<string, Sent>()

  /** A worker said a run of the unit began or ended there. */
  ran(slot: number, unit: string, on: boolean): void {
    this.#settled(slot, unit)
    if (on) this.#on(slot).add(unit)
    else this.#running.get(slot)?.delete(unit)
  }

  /** All the units a worker runs now, as it says at each beat: a word that was lost is put right here. */
  beat(slot: number, running: readonly string[]): void {
    this.#running.set(slot, new Set(running))
    for (const [unit, sent] of this.#sent) {
      if (sent.slot !== slot) continue
      sent.beats -= 1
      if (sent.beats <= 0) this.#sent.delete(unit)
    }
  }

  sent(slot: number, unit: string): void {
    this.#sent.set(unit, { slot, beats: SENT_BEATS })
  }

  /** The call did not start anything: its worker refused it or did not answer. */
  refused(slot: number, unit: string): void {
    this.#settled(slot, unit)
  }

  fell(slot: number): void {
    this.#running.delete(slot)
    for (const [unit, sent] of this.#sent) if (sent.slot === slot) this.#sent.delete(unit)
  }

  works(slot: number, unit: string): boolean {
    return this.#running.get(slot)?.has(unit) === true || this.#sent.get(unit)?.slot === slot
  }

  of(slot: number): number {
    const units = new Set(this.#running.get(slot))
    for (const [unit, sent] of this.#sent) if (sent.slot === slot) units.add(unit)
    return units.size
  }

  #on(slot: number): Set<string> {
    const known = this.#running.get(slot) ?? new Set<string>()
    this.#running.set(slot, known)
    return known
  }

  #settled(slot: number, unit: string): void {
    if (this.#sent.get(unit)?.slot === slot) this.#sent.delete(unit)
  }
}
