export type Assignment = Readonly<{ slot: number; epoch: number }>

export type SlotStatus = 'cold' | 'starting' | 'up' | 'down'

export type Placement =
  | Readonly<{ kind: 'sent'; assignment: Assignment }>
  | Readonly<{ kind: 'start'; slot: number }>
  | Readonly<{ kind: 'coming'; slot: number }>
  | Readonly<{ kind: 'wait' }>
  | Readonly<{ kind: 'none' }>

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
    // What a unit had under way is in its slot's own domains: it waits for that slot, and goes nowhere else.
    const home = this.#fellFrom.get(unit)
    const live = home === undefined ? this.#slots.filter(among) : among(home) ? [home] : []
    const [least] = [...live].sort(
      (left, right) => this.unitsOf(left) - this.unitsOf(right) || left - right,
    )
    if (least === undefined) return undefined
    this.#fellFrom.delete(unit)
    this.#epoch += 1
    const assignment = { slot: least, epoch: this.#epoch }
    this.#units.set(unit, assignment)
    return assignment
  }

  place(unit: string, status: (slot: number) => SlotStatus, busyAt: number): Placement {
    const up = (slot: number): boolean => status(slot) === 'up'
    const known = this.#units.get(unit)
    const home = known?.slot ?? this.#fellFrom.get(unit)
    if (home !== undefined) {
      const at = status(home)
      if (at === 'up') return known === undefined ? sentOrNone(this.claim(unit, up)) : sent(known)
      return at === 'cold' ? { kind: 'start', slot: home } : { kind: 'wait' }
    }
    for (const [waiting, slot] of this.#waitsFor)
      if (status(slot) !== 'starting') this.#waitsFor.delete(waiting)
    const roomy = (slot: number): boolean => up(slot) && this.unitsOf(slot) < busyAt
    if (this.#slots.some(roomy)) return this.#sent(unit, this.claim(unit, roomy))
    const starting = this.#slots.filter(slot => status(slot) === 'starting')
    const booked = (slot: number): number =>
      [...this.#waitsFor].filter(([waiting, to]) => to === slot && waiting !== unit).length
    const coming = starting.find(slot => booked(slot) < busyAt)
    if (coming !== undefined) return this.#waitFor(unit, coming, 'coming')
    const cold = this.#slots.find(slot => status(slot) === 'cold')
    if (cold !== undefined) return this.#waitFor(unit, cold, 'start')
    if (starting.length > 0) return { kind: 'wait' }
    return this.#sent(unit, this.claim(unit, up))
  }

  readonly #waitsFor = new Map<string, number>()

  #waitFor(unit: string, slot: number, kind: 'start' | 'coming'): Placement {
    this.#waitsFor.set(unit, slot)
    return { kind, slot }
  }

  #sent(unit: string, assignment: Assignment | undefined): Placement {
    this.#waitsFor.delete(unit)
    return sentOrNone(assignment)
  }

  released(slot: number, unit: string): void {
    if (this.#units.get(unit)?.slot === slot) this.#units.delete(unit)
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
    this.#fellFrom.delete(unit)
    return true
  }

  refused(unit: string, epoch: number): void {
    if (this.#units.get(unit)?.epoch !== epoch) return
    this.#units.delete(unit)
  }

  redirect(unit: string, slot: number): Assignment | undefined {
    if (!this.#slots.includes(slot)) return undefined
    this.#epoch += 1
    const assignment = { slot, epoch: this.#epoch }
    this.#units.set(unit, assignment)
    this.#fellFrom.delete(unit)
    return assignment
  }

  /** A worker said the unit is the worker's of another slot, which does not run now: the unit waits for it. */
  belongs(unit: string, slot: number): void {
    if (!this.#slots.includes(slot)) return
    this.#units.delete(unit)
    this.#fellFrom.set(unit, slot)
  }

  /** The slot a unit waits for: its worker fell, and the unit goes back to it once it runs again. */
  home(unit: string): number | undefined {
    return this.#fellFrom.get(unit)
  }

  /** The slot's worker ended: whatever it held is claimed again by the worker that takes the slot. */
  fell(slot: number): void {
    for (const [unit, each] of this.#units) {
      if (each.slot !== slot) continue
      this.#units.delete(unit)
      this.#fellFrom.set(unit, slot)
    }
  }
}

const sent = (assignment: Assignment): Placement => ({ kind: 'sent', assignment })

const sentOrNone = (assignment: Assignment | undefined): Placement =>
  assignment === undefined ? { kind: 'none' } : sent(assignment)
