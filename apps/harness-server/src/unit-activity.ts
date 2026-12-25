import { announceToParent } from './parent-channel.ts'

export const WORKING_LIMIT = 256

/** `working` counts a unit that was only touched; `running` only one with a run open. */
export type Beat = Readonly<{
  working: readonly string[]
  running?: readonly string[]
  more?: true
}>

type Told =
  | Readonly<{ announce: 'held'; unit: string }>
  | Readonly<{ announce: 'runs'; unit: string; on: boolean }>

export const unitKeyOf = (tenant: string, session: string): string => `${tenant}/${session}`

/** The units this process is at work on, as it tells the daemon at each beat: those with a run open, and those touched
 *  since two beats. That it came to keep a unit, and that a run began or ended, it says at once. */
export class UnitActivity {
  readonly #open = new Set<string>()
  readonly #kept = new Set<string>()
  readonly #tell: (told: Told) => void
  #touched: readonly [Set<string>, Set<string>] = [new Set(), new Set()]

  constructor(tell: (told: Told) => void = announceToParent) {
    this.#tell = tell
  }

  opened(unit: string): void {
    if (this.#open.has(unit)) return
    this.#open.add(unit)
    this.#tell({ announce: 'runs', unit, on: true })
  }

  closed(unit: string): void {
    if (this.#open.delete(unit)) this.#tell({ announce: 'runs', unit, on: false })
    this.#touched[0].add(unit)
  }

  left(unit: string): void {
    this.#kept.delete(unit)
  }

  touched(unit: string): void {
    this.#touched[0].add(unit)
  }

  /** A session committed these kinds of entries: a run under way keeps the unit at work until the run's end is committed. */
  committed(unit: string, kinds: readonly string[]): void {
    if (!this.#kept.has(unit)) {
      this.#kept.add(unit)
      this.#tell({ announce: 'held', unit })
    }
    if (kinds.includes('run.terminal')) this.closed(unit)
    else if (kinds.some(kind => kind.startsWith('run.'))) this.opened(unit)
    else this.touched(unit)
  }

  /** One answer to a beat; what was only touched is said for this answer and the next, then forgotten. */
  beat(): Beat {
    const units = new Set([...this.#open, ...this.#touched[0], ...this.#touched[1]])
    this.#touched = [new Set(), this.#touched[0]]
    return units.size > WORKING_LIMIT
      ? { working: [], more: true }
      : { working: [...units].sort(), running: [...this.#open].sort() }
  }
}

export const unitActivity = new UnitActivity()
