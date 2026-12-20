import type { WorkerSlots } from '@omne-harness/sqlite-provider'

/** The worker slots of one machine: the total, what each worker always has, the most one worker may have, and what each is granted unasked. */
export type BudgetRule = Readonly<{ total: number; floor: number; most: number; share: number }>

type Told = Readonly<{ limit: number; used: number; wants: number }>
type Report = Told & Readonly<{ seq: number }>
type Asked = Readonly<{ seq: number; grant: number; floor: number; most: number }>

export const WORKER_SLOTS_TOPIC = 'worker.slots'
/** A worker is at rest once this many of its answers in a row said that it waits for nothing. */
const CALM_ANSWERS = 3

const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

/** The rule a release states as `workerSlots`; a release that states none hands no slots out, and each worker keeps its own limit. */
export function budgetOf(
  distribution: unknown,
  storageRow: unknown,
  workers = 1,
): BudgetRule | undefined {
  const total: unknown = Reflect.get(
    Object(Reflect.get(Object(distribution), 'workerSlots')),
    'total',
  )
  const { reservedWriterSlots: kept, maxWorkers: most } = Object(storageRow) as Record<
    string,
    unknown
  >
  if (!count(total) || total === 0 || !count(kept) || !count(most)) return undefined
  return { total, floor: kept + 1, most, share: Math.min(most, Math.floor(total / workers)) }
}

export function unfitOf(rule: BudgetRule | undefined, workers: number): string | undefined {
  if (rule === undefined || SlotBudget.fits(rule, workers)) return undefined
  const least = String(workers * rule.floor)
  return `workerSlots.total is ${String(rule.total)}, and ${String(workers)} workers need at least ${least}: each always has ${String(rule.floor)}`
}

function askedOf(said: unknown): Asked | undefined {
  const { seq, grant, floor, most } = Object(said) as Record<string, unknown>
  if (!count(seq) || !count(grant) || !count(floor) || !count(most)) return undefined
  return { seq, grant, floor, most }
}

function toldOf(pong: unknown): Report | undefined {
  const said = (pong as { budget?: unknown } | null)?.budget
  const { seq, limit, used, wants } = Object(said) as Record<string, unknown>
  if (!count(seq) || !count(limit) || !count(used) || !count(wants)) return undefined
  return used > limit ? undefined : { seq, limit, used, wants }
}

/** In the daemon: what each worker is granted. A slot a worker gives back is free only once that worker said its lower limit. */
export class SlotBudget {
  readonly #rule: BudgetRule
  readonly #slots: readonly number[]
  readonly #granted = new Map<number, number>()
  readonly #told = new Map<number, Told>()
  readonly #changed = new Map<number, number>()
  readonly #born = new Map<number, number>()
  readonly #calm = new Map<number, number>()
  readonly #running = new Set<number>()
  #seq = 0

  static fits(rule: BudgetRule, workers: number): boolean {
    return rule.total >= workers * rule.floor
  }

  constructor(rule: BudgetRule, slots: readonly number[], running: readonly number[] = slots) {
    this.#rule = rule
    this.#slots = [...slots].sort((left, right) => left - right)
    for (const slot of running) this.started(slot)
  }

  started(slot: number): void {
    this.#running.add(slot)
    this.fell(slot)
  }

  fell(slot: number): void {
    this.#granted.set(slot, this.#rule.floor)
    this.#told.set(slot, { limit: this.#rule.floor, used: 0, wants: 0 })
    this.#changed.delete(slot)
    this.#calm.delete(slot)
    this.#born.set(slot, this.#seq + 1)
  }

  said(slot: number, pong: unknown): void {
    const told = toldOf(pong)
    if (told === undefined || told.seq < (this.#born.get(slot) ?? 0)) return
    this.#told.set(slot, told)
    this.#calm.set(slot, told.wants > 0 ? 0 : (this.#calm.get(slot) ?? 0) + 1)
    if (told.seq >= (this.#changed.get(slot) ?? 0)) this.#changed.delete(slot)
  }

  #free(): number {
    let held = 0
    for (const slot of this.#slots)
      held += this.#running.has(slot)
        ? Math.max(this.#granted.get(slot) ?? 0, this.#told.get(slot)?.limit ?? 0)
        : this.#rule.floor
    return this.#rule.total - held
  }

  #grant(slot: number, grant: number): void {
    this.#granted.set(slot, grant)
    this.#changed.set(slot, this.#seq)
  }

  #settled(): readonly (readonly [number, number, Told])[] {
    return this.#slots.flatMap(slot =>
      this.#changed.has(slot) || !this.#running.has(slot)
        ? []
        : [[slot, this.#granted.get(slot) as number, this.#told.get(slot) as Told] as const],
    )
  }

  beat(): Readonly<{ seq: number; grants: ReadonlyMap<number, number> }> {
    this.#seq += 1
    const { most, share } = this.#rule
    let free = Math.max(this.#free(), 0)
    let short = 0
    const raise = (slot: number, granted: number, by: number): number => {
      const give = Math.max(Math.min(by, free, most - granted), 0)
      if (give > 0) this.#grant(slot, granted + give)
      free -= give
      return give
    }
    for (const [slot, granted, told] of this.#settled())
      short += Math.min(told.wants, most - granted) - raise(slot, granted, told.wants)
    for (const [slot, granted] of this.#settled()) raise(slot, granted, share - granted)
    if (short > 0) this.#takeBack(short)
    return { seq: this.#seq, grants: new Map(this.#granted) }
  }

  turn(): ReadonlyMap<number, Asked> {
    const { seq, grants } = this.beat()
    const { floor, most } = this.#rule
    return new Map([...grants].map(([slot, grant]) => [slot, { seq, grant, floor, most }]))
  }

  #takeBack(short: number): void {
    let rests = 0
    let from: readonly [number, number] | undefined
    for (const [slot, granted, told] of this.#settled()) {
      const calm = (this.#calm.get(slot) ?? 0) >= CALM_ANSWERS
      const atRest = calm ? granted - Math.max(this.#rule.floor, told.used) : 0
      if (atRest <= rests) continue
      rests = atRest
      from = [slot, granted]
    }
    if (from !== undefined) this.#grant(from[0], from[1] - Math.min(rests, short))
  }
}

export type Budget = Pick<SlotBudget, 'said' | 'fell' | 'started' | 'turn'>

const NO_BUDGET: Budget = {
  said: () => undefined,
  fell: () => undefined,
  started: () => undefined,
  turn: () => new Map(),
}

export const budgetFor = (
  rule: BudgetRule | undefined,
  slots: readonly number[],
  running: readonly number[] = slots,
): Budget => (rule === undefined ? NO_BUDGET : new SlotBudget(rule, slots, running))

/** In a worker: the limit it keeps. It rises only when the daemon grants more, and it falls before the daemon hears that it fell. */
export class WorkerLimit {
  readonly #rule: Pick<BudgetRule, 'floor' | 'most'>
  #limit: number

  constructor(rule: Pick<BudgetRule, 'floor' | 'most'>) {
    this.#rule = rule
    this.#limit = rule.floor
  }

  now(): number {
    return this.#limit
  }

  granted(grant: number, used: number): void {
    this.#limit =
      grant > this.#limit
        ? Math.min(grant, this.#rule.most)
        : Math.max(grant, used, this.#rule.floor)
  }
}

/** In a worker: the Worker slots of its storage, kept to what the daemon grants at each beat. */
export class OwnSlots {
  #slots: WorkerSlots | undefined
  #limit: WorkerLimit | undefined
  #told: Report | null = null

  holds(slots: WorkerSlots | undefined): void {
    this.#slots = slots
  }

  told(): Report | null {
    return this.#told
  }

  beat(said: unknown): Readonly<{ budget?: Report }> {
    const asked = askedOf(said)
    const slots = this.#slots
    if (asked === undefined || slots === undefined) return {}
    const { used, waiting } = slots.state()
    this.#limit ??= new WorkerLimit(asked)
    this.#limit.granted(asked.grant, used)
    void slots.limit(asked.grant).catch(() => undefined)
    this.#told = { seq: asked.seq, limit: this.#limit.now(), used, wants: waiting }
    return { budget: this.#told }
  }
}

export const ownSlots = new OwnSlots()
