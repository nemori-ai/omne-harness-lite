import {
  isThere,
  keepingOf,
  NO_ROW,
  stepKeeping,
  type Keeping,
  type KeepingEvent,
} from './keeping.ts'
import type { Timers } from './timers.ts'

const AGAIN_MS = 1000

/** Whoever keeps the account now does not have it, so nobody is told that it is so. */
export class NotOnDisk extends Error {
  constructor() {
    super('this is not on the disk')
  }
}

type Row = { state: Keeping; readonly waiting: Set<PromiseWithResolvers<void>> }

/** Rows of a disk by their name, each kept as it was last wanted; null: there is none. */
export class InStep<Value> {
  private readonly rows = new Map<string, Row>()
  private readonly write: (name: string, value: Value | null) => Promise<boolean>
  private readonly timers: Timers
  private isOver = false

  constructor(
    write: (name: string, value: Value | null) => Promise<boolean>,
    timers: Timers,
  ) {
    this.write = write
    this.timers = timers
  }

  /** So it was found there. */
  read(name: string, value: Value): void {
    this.rows.set(name, { state: keepingOf(JSON.stringify(value)), waiting: new Set() })
  }
  /** Over once the disk has what is wanted of it by then. */
  async put(name: string, value: Value | null): Promise<void> {
    this.apply(name, { kind: 'want', row: JSON.stringify(value) })
    await this.there(name)
  }
  async there(name: string): Promise<void> {
    const row = this.rows.get(name)
    if (row === undefined) return
    const waits = Promise.withResolvers<void>()
    row.waiting.add(waits)
    this.answers(name, row)
    await waits.promise
  }
  end(): void {
    this.isOver = true
    for (const [name, row] of this.rows) this.answers(name, row)
  }

  private apply(name: string, event: KeepingEvent): void {
    const row = this.rows.get(name) ?? { state: keepingOf(NO_ROW), waiting: new Set() }
    this.rows.set(name, row)
    const { state, effect } = stepKeeping(row.state, event)
    row.state = state
    this.answers(name, row)
    if (effect === null || this.isOver) return
    if (effect.do === 'write') void this.writes(name, effect.row)
    else this.timers.after(AGAIN_MS, () => this.apply(name, { kind: 'again' }))
  }
  private async writes(name: string, text: string): Promise<void> {
    const well = await this.write(name, JSON.parse(text) as Value | null).catch(() => false)
    this.apply(name, { kind: 'wrote', well })
  }
  private answers(name: string, { state, waiting }: Row): void {
    const isDone = isThere(state)
    if (!isDone && !this.isOver) return
    for (const waits of waiting) {
      if (isDone) waits.resolve()
      else waits.reject(new NotOnDisk())
    }
    waiting.clear()
    if (isDone && state.disk === NO_ROW) this.rows.delete(name)
  }
}
