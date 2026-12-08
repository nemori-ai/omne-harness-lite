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

/** The count for a machine that says nothing: the smaller of what its cores and its memory hold,
 *  then two thirds of it, because the machine runs other things too. */
export function defaultWorkers(machine: Machine): number {
  const rule = WORKER_COUNT_RULE
  const byCores = machine.cores - rule.spareCores
  const budget = machine.memoryBytes * rule.memoryShare - rule.reservedBytes
  const byMemory = Math.floor(budget / rule.bytesPerWorker)
  const held = Math.floor(Math.min(byCores, byMemory) * rule.share)
  return Math.max(1, Math.min(held, rule.max))
}

export type ChildName = Readonly<{ role: 'storage' | 'worker'; slot?: number }>

export const labelOf = (child: ChildName): string =>
  child.slot === undefined ? child.role : `${child.role} ${String(child.slot)}`

/** The falls of each child, kept only inside the window that judges it. */
export class RestartLog {
  readonly #falls = new Map<string, number[]>()
  readonly #now: () => number

  constructor(now: () => number) {
    this.#now = now
  }

  /** Records one fall; true while the child may be started again. */
  allows(child: ChildName): boolean {
    const limit = child.role === 'storage' ? STORAGE_RESTART_LIMIT : WORKER_RESTART_LIMIT
    const now = this.#now()
    const kept = (this.#falls.get(labelOf(child)) ?? []).filter(at => at > now - limit.withinMs)
    kept.push(now)
    this.#falls.set(labelOf(child), kept)
    return kept.length <= limit.max
  }
}
