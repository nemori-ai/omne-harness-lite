export const WORKING_LIMIT = 256

export type Beat = Readonly<{ working: readonly string[]; more?: true }>

export const unitKeyOf = (tenant: string, session: string): string => `${tenant}/${session}`

/** The units this process is at work on, as it tells the daemon at each beat: those with a run open, and those touched since two beats. */
export class UnitActivity {
  readonly #open = new Set<string>()
  #touched: readonly [Set<string>, Set<string>] = [new Set(), new Set()]

  opened(unit: string): void {
    this.#open.add(unit)
  }

  closed(unit: string): void {
    this.#open.delete(unit)
    this.#touched[0].add(unit)
  }

  touched(unit: string): void {
    this.#touched[0].add(unit)
  }

  /** A session committed these kinds of entries: a run under way keeps the unit at work until the run's end is committed. */
  committed(unit: string, kinds: readonly string[]): void {
    if (kinds.includes('run.terminal')) this.closed(unit)
    else if (kinds.some(kind => kind.startsWith('run.'))) this.opened(unit)
    else this.touched(unit)
  }

  /** One answer to a beat; what was only touched is said for this answer and the next, then forgotten. */
  beat(): Beat {
    const units = new Set([...this.#open, ...this.#touched[0], ...this.#touched[1]])
    this.#touched = [new Set(), this.#touched[0]]
    return units.size > WORKING_LIMIT ? { working: [], more: true } : { working: [...units].sort() }
  }
}

export const unitActivity = new UnitActivity()
