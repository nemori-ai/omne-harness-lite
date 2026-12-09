/** The worker slots of one machine: the total, what each worker always has, and the most one worker may have. */
export type BudgetRule = Readonly<{ total: number; floor: number; most: number }>

type Told = Readonly<{ limit: number; used: number; wants: number }>

const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

/** The rule a release states as `workerSlots`; a release that states none hands no slots out, and each worker keeps its own limit. */
export function budgetOf(
  distribution: unknown,
  worker: Readonly<{ reservedWriterSlots: number; maxWorkers: number }>,
): BudgetRule | undefined {
  const total: unknown = Reflect.get(
    Object(Reflect.get(Object(distribution), 'workerSlots')),
    'total',
  )
  if (!count(total) || total === 0) return undefined
  return { total, floor: worker.reservedWriterSlots + 1, most: worker.maxWorkers }
}

function toldOf(pong: unknown): (Told & Readonly<{ seq: number }>) | undefined {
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
  #seq = 0

  static fits(rule: BudgetRule, workers: number): boolean {
    return rule.total >= workers * rule.floor
  }

  constructor(rule: BudgetRule, slots: readonly number[]) {
    this.#rule = rule
    this.#slots = [...slots].sort((left, right) => left - right)
    for (const slot of this.#slots) this.fell(slot)
  }

  fell(slot: number): void {
    this.#granted.set(slot, this.#rule.floor)
    this.#told.set(slot, { limit: this.#rule.floor, used: 0, wants: 0 })
    this.#changed.delete(slot)
    this.#born.set(slot, this.#seq + 1)
  }

  said(slot: number, pong: unknown): void {
    const told = toldOf(pong)
    if (told === undefined || told.seq < (this.#born.get(slot) ?? 0)) return
    this.#told.set(slot, told)
    if (told.seq >= (this.#changed.get(slot) ?? 0)) this.#changed.delete(slot)
  }

  #free(): number {
    let held = 0
    for (const slot of this.#slots)
      held += Math.max(this.#granted.get(slot) ?? 0, this.#told.get(slot)?.limit ?? 0)
    return this.#rule.total - held
  }

  #grant(slot: number, grant: number): void {
    this.#granted.set(slot, grant)
    this.#changed.set(slot, this.#seq)
  }

  #settled(): readonly (readonly [number, number, Told])[] {
    return this.#slots.flatMap(slot =>
      this.#changed.has(slot)
        ? []
        : [[slot, this.#granted.get(slot) as number, this.#told.get(slot) as Told] as const],
    )
  }

  beat(): Readonly<{ seq: number; grants: ReadonlyMap<number, number> }> {
    this.#seq += 1
    let free = this.#free()
    let waiting = false
    for (const [slot, granted, told] of this.#settled()) {
      const give = Math.min(told.wants, Math.max(free, 0), this.#rule.most - granted)
      if (give > 0) this.#grant(slot, granted + give)
      free -= Math.max(give, 0)
      waiting ||= told.wants > give
    }
    if (waiting && free <= 0) this.#takeBack()
    return { seq: this.#seq, grants: new Map(this.#granted) }
  }

  #takeBack(): void {
    for (const [slot, granted, told] of this.#settled()) {
      const kept = Math.max(this.#rule.floor, told.used)
      if (told.wants === 0 && granted > kept) return this.#grant(slot, kept)
    }
  }
}

/** In a worker: the limit it keeps. It rises only when the daemon grants more, and it falls before the daemon hears that it fell. */
export class WorkerLimit {
  readonly #rule: BudgetRule
  #limit: number

  constructor(rule: BudgetRule) {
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
