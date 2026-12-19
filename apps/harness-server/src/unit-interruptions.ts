export type FallBasis = Readonly<{
  slot: number
  pid: number
  code: number | null
  signal: string | null
  /** The unit the fallen process traced its fall to, with the error it fell on. */
  traced: Readonly<{ unit: string; error: string }> | null
  /** The heartbeat judged the process stopped and the daemon ended it. */
  judged: boolean
}>

export type UnitPause = Readonly<{ interruptions: number; traced: string | null }>

type Fall = Readonly<{
  slot: number
  pid: number
  code: number | null
  signal: string | null
  basis: 'traced' | 'busy'
  judged: boolean
  error?: string
}>

type State = 'normal' | 'settling' | 'isolated' | 'trying'

type Kept = { count: number; state: State; falls: Fall[] }

export type DoorAnswer =
  | Readonly<{ kind: 'forward'; pause?: UnitPause }>
  | Readonly<{ kind: 'isolated'; interruptions: number; last: Fall | null }>

const firstLine = (text: string): string => text.split('\n')[0] ?? ''

/** What the daemon keeps of each session unit: how often in a row its work in hand was cut off by its holder's
 *  fall, and whether it is normal, paused until its holder writes the outcome, or isolated. All of it is soft:
 *  a daemon that starts again knows none of it, and a paused session still waits in its own log. */
export class UnitInterruptions {
  readonly #limit: number
  readonly #write: (record: Record<string, unknown>) => void
  readonly #stderr: (line: string) => void
  readonly #kept = new Map<string, Kept>()
  readonly #seen = new Set<string>()

  constructor(
    options: Readonly<{
      limit: number
      write: (record: Record<string, unknown>) => void
      stderr: (line: string) => void
    }>,
  ) {
    this.#limit = options.limit
    this.#write = options.write
    this.#stderr = options.stderr
  }

  countOf(unit: string): number {
    return this.#kept.get(unit)?.count ?? 0
  }

  /** The holder fell: each unit it was at work on is counted once, or only the one its fall was traced to. */
  fell(busy: readonly string[], basis: FallBasis): void {
    const units = basis.traced === null ? busy : [basis.traced.unit]
    const fall: Fall = {
      slot: basis.slot,
      pid: basis.pid,
      code: basis.code,
      signal: basis.signal,
      basis: basis.traced === null ? 'busy' : 'traced',
      judged: basis.judged,
      ...(basis.traced === null ? {} : { error: firstLine(basis.traced.error) }),
    }
    for (const unit of new Set(units)) {
      this.#seen.delete(unit)
      const kept = this.#kept.get(unit) ?? { count: 0, state: 'normal' as State, falls: [] }
      kept.count += 1
      kept.falls.push(fall)
      this.#kept.set(unit, kept)
      if (kept.state === 'normal' && kept.count >= this.#limit) this.#become(unit, kept, 'settling')
      else if (kept.state === 'settling' || kept.state === 'trying')
        this.#become(unit, kept, 'isolated')
    }
  }

  /** The unit went to a holder that has not yet said it took it up. */
  handed(unit: string): void {
    this.#seen.delete(unit)
  }

  /** A holder said which of its units it is at work on: one it said before and no longer says is done. */
  heard(working: readonly string[], holds: (unit: string) => boolean = () => true): void {
    const now = new Set(working)
    for (const unit of now) this.#seen.add(unit)
    for (const unit of this.#kept.keys())
      if (this.#seen.has(unit) && !now.has(unit) && holds(unit)) {
        this.#seen.delete(unit)
        this.#kept.delete(unit)
      }
  }

  /** Isolated and not let through by a retry: no worker is given the unit. */
  isolated(unit: string): boolean {
    return this.#kept.get(unit)?.state === 'isolated'
  }

  pauseOf(unit: string): UnitPause | undefined {
    const kept = this.#kept.get(unit)
    if (kept === undefined || (kept.state !== 'settling' && kept.state !== 'trying'))
      return undefined
    return this.#pause(kept)
  }

  /** How the front door answers a request for the unit: a retry lets one outcome-only attempt through isolation. */
  answer(unit: string, request: 'read' | 'advance' | 'retry'): DoorAnswer {
    const kept = this.#kept.get(unit)
    if (kept === undefined || kept.state === 'normal') return { kind: 'forward' }
    if (kept.state === 'isolated' && request === 'retry') kept.state = 'trying'
    if (kept.state === 'isolated')
      return { kind: 'isolated', interruptions: kept.count, last: kept.falls.at(-1) ?? null }
    return { kind: 'forward', pause: this.#pause(kept) }
  }

  #pause(kept: Kept): UnitPause {
    return { interruptions: kept.count, traced: kept.falls.at(-1)?.error ?? null }
  }

  #become(unit: string, kept: Kept, state: 'settling' | 'isolated'): void {
    kept.state = state
    const kind = state === 'settling' ? 'unit-paused' : 'unit-isolated'
    this.#write({ kind, unit, interruptions: kept.count, falls: [...kept.falls] })
    this.#stderr(
      state === 'settling'
        ? `daemon: the work of ${unit} was cut off ${String(kept.count)} times in a row; its holder writes only the outcome`
        : `daemon: the holder of ${unit} fell while it wrote the outcome; no process opens it until a retry`,
    )
  }
}
