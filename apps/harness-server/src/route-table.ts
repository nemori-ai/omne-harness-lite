export type Assignment = Readonly<{ slot: number; epoch: number }>

export type SlotStatus = 'cold' | 'starting' | 'up' | 'down'

export type Placement =
  | Readonly<{ kind: 'sent'; assignment: Assignment }>
  | Readonly<{ kind: 'start'; slot: number }>
  | Readonly<{ kind: 'coming'; slot: number }>
  | Readonly<{ kind: 'wait' }>
  | Readonly<{ kind: 'none' }>

export type Room =
  | Readonly<{ kind: 'roomy'; slot: number }>
  | Extract<Placement, Readonly<{ kind: 'start' | 'coming' }>>

/** The slots as they are now. `load` counts the sessions that run, not the ones that are kept. */
export type Slots = Readonly<{
  status: (slot: number) => SlotStatus
  load: (slot: number) => number
  busyAt: number
}>

/** The daemon's table of units to slots. A lost table costs one more try, never a wrong answer. */
export class RouteTable {
  readonly #slots: readonly number[]
  readonly #units = new Map<string, Assignment>()
  #epoch = 0
  readonly #fellFrom = new Map<string, number>()
  readonly #waitsFor = new Map<string, number>()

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

  claim(
    unit: string,
    among: (slot: number) => boolean = () => true,
    load: (slot: number) => number = () => 0,
  ): Assignment | undefined {
    const known = this.#units.get(unit)
    if (known !== undefined) return known
    // What a unit had under way is in its slot's own domains: it waits for that slot, and goes nowhere else.
    const home = this.#fellFrom.get(unit)
    const live = home === undefined ? this.#slots.filter(among) : among(home) ? [home] : []
    const least = this.#leastOf(live, load)
    if (least === undefined) return undefined
    this.#fellFrom.delete(unit)
    this.#epoch += 1
    const assignment = { slot: least, epoch: this.#epoch }
    this.#units.set(unit, assignment)
    return assignment
  }

  place(unit: string, slots: Slots): Placement {
    const up = (slot: number): boolean => slots.status(slot) === 'up'
    const known = this.#units.get(unit)
    const home = known?.slot ?? this.#fellFrom.get(unit)
    if (home !== undefined) {
      const at = slots.status(home)
      if (at === 'up') return known === undefined ? sentOrNone(this.claim(unit, up)) : sent(known)
      return at === 'cold' ? { kind: 'start', slot: home } : { kind: 'wait' }
    }
    const room = this.room(unit, slots)
    if (room !== undefined && room.kind !== 'roomy') return room
    if (room === undefined && this.#slots.some(slot => slots.status(slot) === 'starting'))
      return { kind: 'wait' }
    const among = room === undefined ? up : (slot: number): boolean => slot === room.slot
    return sentOrNone(this.claim(unit, among, slots.load))
  }

  room(unit: string, { status, load, busyAt }: Slots): Room | undefined {
    this.#waitsFor.delete(unit)
    for (const [waiting, slot] of this.#waitsFor)
      if (status(slot) !== 'starting') this.#waitsFor.delete(waiting)
    const roomy = this.#leastOf(
      this.#slots.filter(slot => status(slot) === 'up' && load(slot) < busyAt),
      load,
    )
    if (roomy !== undefined) return { kind: 'roomy', slot: roomy }
    const booked = (slot: number): number =>
      [...this.#waitsFor.values()].filter(to => to === slot).length
    const coming = this.#slots.find(slot => status(slot) === 'starting' && booked(slot) < busyAt)
    const slot = coming ?? this.#slots.find(each => status(each) === 'cold')
    if (slot === undefined) return undefined
    this.#waitsFor.set(unit, slot)
    return coming === undefined ? { kind: 'start', slot } : { kind: 'coming', slot }
  }

  starting({ status }: Slots): Extract<Room, { kind: 'coming' }> | undefined {
    const slot = this.#slots.find(each => status(each) === 'starting')
    return slot === undefined ? undefined : { kind: 'coming', slot }
  }

  least({ status, load }: Slots): number | undefined {
    return this.#leastOf(
      this.#slots.filter(slot => status(slot) === 'up'),
      load,
    )
  }

  #leastOf(slots: readonly number[], load: (slot: number) => number): number | undefined {
    return slots.toSorted(
      (left, right) =>
        load(left) - load(right) || this.unitsOf(left) - this.unitsOf(right) || left - right,
    )[0]
  }

  released(slot: number, unit: string): void {
    if (this.#units.get(unit)?.slot === slot) this.#units.delete(unit)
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
