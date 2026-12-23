// One topic of the third leg: which of its cells are left, who watches the real keyboard, and when it has to be over.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Line } from '../../src/log.ts'
import type { Row } from '../../src/rows.ts'
import { Stage, type Running } from '../../src/stage.ts'
import type { Scene, Setting } from './scenes.ts'

export type Cell = Readonly<{
  name: string
  setting: Setting
  /** Where trying it more often than this says nothing more. */
  most?: number
  run: (run: Run, scene: Scene, count: number) => Promise<readonly Row[]>
}>
export type Topic = Readonly<{ about: string; each: number; cells: readonly Cell[] }>

type Batch = Readonly<{ cell: string; rows: readonly Row[] }>
export const countedIn = (rows: readonly Row[]): number =>
  rows.filter(row => row.void === undefined).length

const SECONDS = 6 * 60
/** The guard has to outlive the moment everything is broken off, and the closing after it. */
const SECONDS_TO_FINISH = 20
const SECONDS_TO_CLOSE = 90
const ROUNDS = 3
/** How long things take, and when a run was: nothing of the product hangs on it. */
export const now = (): number =>
  /* wall-clock: operation-timing -- How long a trial has run. */ Date.now()
export class Halted extends Error {}

/** What a program has written since it was last asked, after the last line of each kind it wrote before. */
export class Tail {
  private at = 0
  private readonly before = new Map<string, Line>()
  private readonly of: Running
  constructor(of: Running) {
    this.of = of
  }
  take(): readonly Line[] {
    const fresh = this.of.lines().slice(this.at)
    const lines = [...this.before.values(), ...fresh].sort((one, other) => one.t - other.t)
    this.at += fresh.length
    for (const line of fresh) this.before.set(`${line.kind} ${String(line['of'] ?? '')}`, line)
    return lines
  }
}

export class Run {
  readonly stage: Stage
  readonly directory: string
  private readonly journal: string
  private startedAt = now()
  private readonly halted: Promise<never>
  private halt: (error: Halted) => void = () => {}
  private why: string | undefined

  constructor(out: string, topic: string) {
    const place = join(out, topic)
    this.directory = join(place, 'raw', new Date(now()).toISOString().replaceAll(/[:.]/g, '-'))
    mkdirSync(this.directory, { recursive: true })
    this.journal = join(place, 'cells.jsonl')
    this.stage = new Stage(this.directory)
    this.halted = new Promise((_, refuse) => (this.halt = refuse))
    this.halted.catch(() => {})
  }

  stop(why: string): void {
    this.why ??= why
    this.stage.seal()
    this.halt(new Halted(this.why))
  }
  async until<T>(what: Promise<T>): Promise<T> {
    what.catch(() => {})
    if (this.why !== undefined) throw new Halted(this.why)
    return Promise.race([what, this.halted])
  }
  pause(ms: number): Promise<void> {
    return this.until(sleep(ms))
  }
  secondsLeft(): number {
    return SECONDS - (now() - this.startedAt) / 1000
  }

  /** Everything tried so far, in this run and in those before it. */
  rowsOf(cell: Cell): readonly Row[] {
    if (!existsSync(this.journal)) return []
    const lines = readFileSync(this.journal, 'utf8').split('\n')
    const batches = lines.filter(line => line !== '').map(line => JSON.parse(line) as Batch)
    return batches.filter(batch => batch.cell === cell.name).flatMap(batch => batch.rows)
  }
  missing(cell: Cell, each: number): number {
    return Math.max(0, Math.min(each, cell.most ?? each) - countedIn(this.rowsOf(cell)))
  }

  async reach(what: () => boolean, withinMs: number): Promise<boolean> {
    for (let left = withinMs / 10; left > 0 && !what(); left -= 1) await this.pause(10)
    return what()
  }

  async try(cell: Cell, scene: Scene, each: number): Promise<void> {
    for (let round = 0; round < ROUNDS && this.secondsLeft() > 0; round += 1) {
      const missing = this.missing(cell, each)
      if (missing === 0) return
      const rows = await cell.run(this, scene, missing)
      const batch = { cell: cell.name, raw: this.directory, rows }
      appendFileSync(this.journal, `${JSON.stringify(batch)}\n`)
    }
  }

  async guard(): Promise<() => Promise<void>> {
    const guard = this.stage.hand('guard', {
      directory: this.stage.directory,
      parent: process.pid,
      seconds: SECONDS + SECONDS_TO_FINISH + SECONDS_TO_CLOSE,
      rest: 3,
      patience: 60,
    })
    const clear = await this.until(guard.first('clear', 70_000)).catch(async (error: unknown) => {
      await this.stage.close()
      throw new Halted(String(error))
    })
    this.startedAt = now()
    process.stdout.write(`the machine is free; its input source is ${String(clear['source'])}\n`)
    void guard.done().then(() => this.stop('nobody watches the real keyboard any more'))
    const watching = setInterval(() => {
      const closing = guard.lines().find(line => line.kind === 'closing')
      if (closing !== undefined) this.stop(String(closing['why']))
    }, 50)
    const ending = setTimeout(
      () => this.stop('the time of the topic is up'),
      (SECONDS + SECONDS_TO_FINISH) * 1000,
    )
    return async () => {
      clearInterval(watching)
      clearTimeout(ending)
      await this.stage.close()
      const restored = guard.lines().find(line => line.kind === 'restored')
      if (restored?.['same'] !== true)
        process.stdout.write(`LOOK: the input source is ${String(restored?.['source'])} now\n`)
      const left = this.stage.left()
      if (left.length > 0) process.stdout.write(`LOOK: still there: ${left.join(', ')}\n`)
    }
  }
}
