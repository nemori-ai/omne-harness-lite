import { RouteTable, type Slots, type SlotStatus } from './route-table.ts'
import type { S0Record } from './run.ts'
import { SlotLoad } from './slot-load.ts'
import type { UnitInterruptions, UnitPause } from './unit-interruptions.ts'

export type UnitCall = Readonly<{
  unit: string
  commits: boolean
  /** The unit did not move for this call, though it was asked to or a slot was started: it is served where it is. */
  stays?: true
}>

export type Waited = Readonly<{ until: Promise<boolean>; elseStays?: true }>

export type Chosen = number | Waited | 'returning' | undefined

export type PlacingPorts = Readonly<{
  slots: readonly number[]
  status: (slot: number) => SlotStatus
  start: (slot: number) => Promise<boolean>
  busyAt: number
  leave: (slot: number, unit: string) => Promise<boolean>
  adopt: (slot: number, unit: string, pause: UnitPause | undefined) => void
  stay?: (slot: number, unit: string) => void
  write: (record: S0Record) => void
  interruptions: Pick<UnitInterruptions, 'handed' | 'isolated' | 'pauseOf'>
}>

/** Which worker each unit goes to: where it is kept, else to the worker that runs least. A unit at rest whose worker
 *  is full moves to one with room; one with work stays. All of it is a guess the unit's lock decides on. */
export class UnitPlacing {
  readonly #ports: PlacingPorts
  readonly #table: RouteTable
  readonly #slots: Slots
  readonly #load = new SlotLoad()
  readonly #orphans = new Set<string>()
  readonly #moving = new Map<string, Promise<boolean>>()

  constructor(ports: PlacingPorts) {
    this.#ports = ports
    this.#table = new RouteTable(ports.slots)
    this.#slots = {
      status: ports.status,
      load: slot => this.#load.of(slot),
      busyAt: ports.busyAt,
    }
  }

  slotOf(unit: string): number | undefined {
    return this.#table.of(unit)?.slot
  }

  choose(call: UnitCall): Chosen {
    return this.#moved(call) ?? this.#placed(call.unit)
  }

  sent(call: UnitCall, slot: number): void {
    if (call.commits) this.#load.sent(slot, call.unit)
  }

  refused(call: UnitCall, slot: number): void {
    if (call.commits) this.#load.refused(slot, call.unit)
  }

  async elsewhere(call: UnitCall, asked: number, owner: number | undefined): Promise<UnitCall> {
    if (owner === undefined || !this.#movable(call, owner)) {
      this.#ownedBy(call.unit, owner)
      return call
    }
    if (await this.#move(call.unit, owner, asked)) return call
    this.#ownedBy(call.unit, owner)
    return { ...call, stays: true }
  }

  ran(slot: number, unit: string, on: boolean): void {
    this.#load.ran(slot, unit, on)
  }

  beat(slot: number, running: readonly string[]): void {
    this.#load.beat(slot, running)
  }

  held(slot: number, unit: string): void {
    if (this.#table.of(unit) === undefined && !this.#moving.has(unit)) this.#goesTo(unit, slot)
  }

  released(slot: number, unit: string): void {
    this.#table.released(slot, unit)
    this.#load.ran(slot, unit, false)
  }

  fell(slot: number): void {
    this.#table.fell(slot)
    this.#load.fell(slot)
  }

  unheld(unit: string, home: number | undefined): void {
    if (this.#table.of(unit) !== undefined) return
    if (home !== undefined && this.#unstarted(home)) this.#table.belongs(unit, home)
    this.#orphans.add(unit)
  }

  heldBy(unit: string, slot: number | undefined): void {
    const waitsFor = slot === undefined ? this.slotOf(unit) : slot
    if (waitsFor === undefined) return
    if (slot === undefined || this.#unstarted(slot)) {
      this.#table.belongs(unit, waitsFor)
      this.#orphans.add(unit)
      if (slot !== undefined) this.reassign()
      return
    }
    if (this.slotOf(unit) === slot) return
    this.#goesTo(unit, slot)
    this.#adopt(slot, unit)
  }

  /** A worker made a session and drives it only on a word from here: it goes to the worker that runs least, started
   *  first when all are full, and leaves its maker only once that one can take it. */
  async made(maker: number, unit: string): Promise<void> {
    this.held(maker, unit)
    const to = await this.#roomFor(unit, maker)
    if (to !== maker && (await this.#move(unit, maker, to))) return this.#adopt(to, unit)
    this.#load.sent(maker, unit)
    this.#ports.stay?.(maker, unit)
  }

  async #roomFor(unit: string, maker: number): Promise<number> {
    const room = this.#table.room(unit, this.#slots)
    const coming = room === undefined ? this.#table.starting(this.#slots) : room
    if (coming !== undefined && coming.kind !== 'roomy')
      return (await this.#ports.start(coming.slot)) ? this.#roomFor(unit, maker) : maker
    const to = coming?.slot ?? this.#table.least(this.#slots) ?? maker
    this.#load.sent(to, unit)
    return to
  }

  /** Gives every unit a worker reported pending and unheld to a live worker, which takes its work up again:
   *  a unit whose worker fell goes back to that slot and waits; a unit with nothing pending is not brought back. */
  reassign(): void {
    for (const unit of this.#orphans) {
      if (this.#ports.interruptions.isolated(unit) || this.#table.of(unit) !== undefined) {
        this.#orphans.delete(unit)
        continue
      }
      const placed = this.#table.place(unit, this.#slots)
      if (placed.kind === 'start' || placed.kind === 'coming')
        void this.#ports.start(placed.slot).then(up => {
          // A refusal is final: the daemon is stopping, or the slot fell and its restart reassigns.
          if (up) this.reassign()
        })
      if (placed.kind !== 'sent') continue
      const { assignment } = placed
      this.#orphans.delete(unit)
      this.#ports.write({ kind: 'route', unit, slot: assignment.slot, epoch: assignment.epoch })
      this.#adopt(assignment.slot, unit)
    }
  }

  #placed(unit: string): Chosen {
    const before = this.#table.of(unit)
    if (before !== undefined && !this.#runs(before.slot)) this.fell(before.slot)
    const placed = this.#table.place(unit, this.#slots)
    if (placed.kind === 'start' || placed.kind === 'coming')
      return { until: this.#ports.start(placed.slot) }
    if (placed.kind === 'wait') return 'returning'
    if (placed.kind === 'none') return undefined
    const { assignment } = placed
    if (before?.epoch !== assignment.epoch) this.#ports.interruptions.handed(unit)
    if (before === undefined)
      this.#ports.write({ kind: 'route', unit, slot: assignment.slot, epoch: assignment.epoch })
    return assignment.slot
  }

  #moved(call: UnitCall): Waited | undefined {
    const { unit } = call
    const moving = this.#moving.get(unit)
    if (moving !== undefined) return { until: moving.then(() => true) }
    const from = this.slotOf(unit)
    if (from === undefined || !this.#movable(call, from)) return undefined
    const room = this.#table.room(unit, this.#slots)
    if (room === undefined) return undefined
    const until =
      room.kind === 'roomy' ? this.#move(unit, from, room.slot) : this.#ports.start(room.slot)
    return { until, elseStays: true }
  }

  #movable({ unit, commits, stays }: UnitCall, from: number): boolean {
    if (!commits || stays === true || !this.#runs(from)) return false
    return !this.#load.works(from, unit) && this.#load.of(from) >= this.#ports.busyAt
  }

  #move(unit: string, from: number, to: number): Promise<boolean> {
    const moving = this.#ports
      .leave(from, unit)
      .catch(() => false)
      .then(gone => {
        this.#moving.delete(unit)
        if (!gone) return false
        this.released(from, unit)
        this.#ports.interruptions.handed(unit)
        if (this.#runs(to)) this.#goesTo(unit, to)
        return true
      })
    this.#moving.set(unit, moving)
    return moving
  }

  #ownedBy(unit: string, owner: number | undefined): void {
    if (owner === undefined) return this.#table.refused(unit, this.#table.of(unit)?.epoch ?? 0)
    if (!this.#runs(owner)) return this.#table.belongs(unit, owner)
    this.#goesTo(unit, owner)
  }

  #goesTo(unit: string, slot: number): void {
    const moved = this.#table.redirect(unit, slot)
    if (moved !== undefined) this.#ports.write({ kind: 'route', unit, ...moved })
  }

  #adopt(slot: number, unit: string): void {
    this.#ports.interruptions.handed(unit)
    this.#load.sent(slot, unit)
    this.#ports.adopt(slot, unit, this.#ports.interruptions.pauseOf(unit))
  }

  #runs(slot: number): boolean {
    return this.#ports.status(slot) === 'up'
  }

  #unstarted(slot: number): boolean {
    const at = this.#ports.status(slot)
    return at === 'cold' || at === 'starting'
  }
}
