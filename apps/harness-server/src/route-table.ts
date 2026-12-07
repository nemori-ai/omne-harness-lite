/** Which worker a unit is sent to, as the daemon remembers it: a hint with an epoch, not a ruling. */
export type Assignment = Readonly<{ slot: number; epoch: number }>

/** The daemon's table of units to slots. A lost table costs one more try, never a wrong answer. */
export class RouteTable {
  readonly #slots: readonly number[]
  readonly #units = new Map<string, Assignment>()
  #epoch = 0
  readonly #fellFrom = new Map<string, number>()

  constructor(slots: readonly number[]) {
    this.#slots = [...slots].sort((left, right) => left - right)
  }

  slots(): readonly number[] {
    return this.#slots
  }

  of(unit: string): Assignment | undefined {
    return this.#units.get(unit)
  }

  unitsOf(slot: number): number {
    let count = 0
    for (const each of this.#units.values()) if (each.slot === slot) count += 1
    return count
  }

  unitsOn(slot: number): string[] {
    return [...this.#units].flatMap(([unit, each]) => (each.slot === slot ? [unit] : []))
  }

  claim(unit: string, among: (slot: number) => boolean = () => true): Assignment | undefined {
    const known = this.#units.get(unit)
    if (known !== undefined) return known
    const live = this.#slots.filter(among)
    if (live.length === 0) return undefined
    const fellFrom = this.#fellFrom.get(unit)
    const spread = live.filter(slot => slot !== fellFrom)
    const [least] = [...(spread.length === 0 ? live : spread)].sort(
      (left, right) => this.unitsOf(left) - this.unitsOf(right) || left - right,
    )
    if (least === undefined) return undefined
    this.#epoch += 1
    const assignment = { slot: least, epoch: this.#epoch }
    this.#units.set(unit, assignment)
    return assignment
  }

  /** A worker says it holds the unit at an epoch: an older report, or an equal one from another slot, is not taken; a newer one is a takeover. */
  confirmed(slot: number, unit: string, epoch: number): boolean {
    const known = this.#units.get(unit)
    if (known !== undefined) {
      if (epoch < known.epoch) return false
      if (epoch === known.epoch) return known.slot === slot
    }
    if (!this.#slots.includes(slot)) return false
    this.#epoch = Math.max(this.#epoch, epoch)
    this.#units.set(unit, { slot, epoch })
    return true
  }

  /** A worker says the unit is not its own, at the epoch it was handed: a stale one changes nothing. */
  refused(unit: string, epoch: number): void {
    if (this.#units.get(unit)?.epoch !== epoch) return
    this.#units.delete(unit)
  }

  /** A worker told the daemon who holds the unit: the table takes the new holder, under a new epoch. */
  redirect(unit: string, slot: number): Assignment | undefined {
    if (!this.#slots.includes(slot)) return undefined
    this.#epoch += 1
    const assignment = { slot, epoch: this.#epoch }
    this.#units.set(unit, assignment)
    return assignment
  }

  /** The slot's worker ended: whatever it held is claimed again, at another slot first. */
  fell(slot: number): void {
    for (const [unit, each] of this.#units) {
      if (each.slot !== slot) continue
      this.#units.delete(unit)
      this.#fellFrom.set(unit, slot)
    }
  }
}
