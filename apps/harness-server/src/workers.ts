import {
  STORAGE_RESTART_LIMIT,
  UNIT_POISON,
  WORKER_COUNT_RULE,
  WORKER_RESTART_LIMIT,
} from './local/operator-defaults.ts'

export type Machine = Readonly<{ cores: number; memoryBytes: number }>

function askedWorkers(distribution: unknown): number | undefined {
  const asked =
    typeof distribution === 'object' && distribution !== null
      ? (distribution as Record<string, unknown>)['workers']
      : undefined
  const fits = typeof asked === 'number' && Number.isSafeInteger(asked) && asked >= 1
  return fits ? Math.min(asked, WORKER_COUNT_RULE.max) : undefined
}

export function workersOf(distribution: unknown): number {
  return askedWorkers(distribution) ?? 1
}

export type Poison = Readonly<{ max: number; withinMs: number }>

export function poisonOf(distribution: unknown): Poison {
  const said: unknown = Reflect.get(Object(distribution), 'unitPause')
  const falls: unknown = Reflect.get(Object(said), 'falls')
  const within: unknown = Reflect.get(Object(said), 'withinSeconds')
  return typeof falls === 'number' && typeof within === 'number'
    ? { max: falls, withinMs: within * 1000 }
    : UNIT_POISON
}

/** Decided once by the daemon: the distribution its children read carries the count, so none decides it again. */
export function settledWorkers(
  distribution: unknown,
  machine: Machine,
): Readonly<{ workers: number; distribution: Readonly<Record<string, unknown>> }> {
  const workers = askedWorkers(distribution) ?? defaultWorkers(machine)
  const said = typeof distribution === 'object' && distribution !== null ? distribution : {}
  return { workers, distribution: { ...said, workers } }
}

/** The count for a machine that says nothing: the smaller of what its cores and its memory hold. The two
 *  cores left out and the quarter of the memory are what the machine keeps for the other things it runs. */
export function defaultWorkers(machine: Machine): number {
  const rule = WORKER_COUNT_RULE
  const byCores = Math.floor((machine.cores - rule.spareCores) / rule.coresPerWorker)
  const budget = machine.memoryBytes * rule.memoryShare - rule.reservedBytes
  const byMemory = Math.floor(budget / rule.bytesPerWorker)
  return Math.max(1, Math.min(byCores, byMemory, rule.max))
}

export type ChildName = Readonly<{ role: 'storage' | 'worker'; slot?: number }>

export const labelOf = (child: ChildName): string =>
  child.slot === undefined ? child.role : `${child.role} ${String(child.slot)}`

/** The falls of each child in a row, each before it stayed up the stable time since it came to accept. */
export class RestartLog {
  readonly #falls = new Map<string, number>()
  readonly #accepting = new Map<string, number | null>()
  readonly #now: () => number
  readonly #began: number

  constructor(now: () => number) {
    this.#now = now
    this.#began = now()
  }

  ready(child: ChildName): void {
    this.#accepting.set(labelOf(child), this.#now())
  }

  /** Records one fall; true while the child may be started again. */
  allows(child: ChildName): boolean {
    const limit = child.role === 'storage' ? STORAGE_RESTART_LIMIT : WORKER_RESTART_LIMIT
    const label = labelOf(child)
    const since = this.#accepting.get(label)
    const stayed = since !== null && this.#now() - (since ?? this.#began) >= limit.stableMs
    const falls = stayed ? 1 : (this.#falls.get(label) ?? 0) + 1
    this.#falls.set(label, falls)
    this.#accepting.set(label, null)
    return falls <= limit.max
  }
}
