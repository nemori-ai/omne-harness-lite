import type { AccountPreferences } from '../ports.ts'
import type { WatchedInstance } from './file-watch.ts'
import { Listeners } from './listeners.ts'

const NAME = 'workspace.conventions-turned-down'
const FORMAT = 'omne/conventions-turned-down@1'
export const KEPT = 100
const READ_AGAIN_MS = 10_000
const TRIES = 3

/** One offer: of an instance, a directory and a convention. */
export type Offered = Readonly<{
  at: WatchedInstance
  path: string
  convention: string
}>
type Row = readonly [workspace: string, instance: string, path: string, convention: string]

const rowOf = ({ at, path, convention }: Offered): Row => [
  at.workspace,
  at.instance,
  path,
  convention,
]
const isRow = (each: unknown): each is Row =>
  Array.isArray(each) && each.length === 4 && each.every(part => typeof part === 'string')
const same = (one: Row, other: Row): boolean => one.every((part, at) => part === other[at])

function rowsIn(value: string | null): readonly Row[] {
  try {
    const { format, rows } = JSON.parse(value ?? '{}') as Readonly<Record<string, unknown>>
    return format === FORMAT && Array.isArray(rows) ? rows.filter(isRow) : []
  } catch {
    return []
  }
}

const FAILED = { kind: 'failed' } as const
/** One that throws did not answer either. */
async function answerOf<T>(ask: () => Promise<T>): Promise<T | typeof FAILED> {
  try {
    return await ask()
  } catch {
    return FAILED
  }
}

type Change = (rows: readonly Row[]) => readonly Row[]

/** What a person does not want to be asked again, kept on their account. Until that is read, nothing is known of it. */
export class TurnedDown {
  readonly told = new Listeners()
  readonly #after: (ms: number, run: () => void) => () => void
  #keeper: AccountPreferences | null = null
  #rows: readonly Row[] | null = null
  #changes: readonly Change[] = []
  #turn: object = {}
  #person: object = {}
  #stop: () => void = () => undefined

  constructor(after: (ms: number, run: () => void) => () => void) {
    this.#after = after
  }

  /** Another person signed in, or whoever keeps it came; null while there is nobody. */
  follow(keeper: AccountPreferences | null): void {
    this.#keeper = keeper
    this.#person = {}
    this.#rows = null
    this.#changes = []
    void this.#go()
  }

  /** Null while it is not known. */
  has(offered: Offered): boolean | null {
    const row = rowOf(offered)
    if (this.#rows === null && this.#keeper !== null) return null
    return this.#now().some(each => same(each, row))
  }

  add(offered: Offered): void {
    const row = rowOf(offered)
    this.#change(rows => [...rows.filter(each => !same(each, row)), row].slice(-KEPT))
  }

  takeBack(offered: Offered): void {
    const row = rowOf(offered)
    if (this.#now().some(each => same(each, row)))
      this.#change(rows => rows.filter(each => !same(each, row)))
  }

  #now(): readonly Row[] {
    return this.#changes.reduce((rows, change) => change(rows), this.#rows ?? [])
  }

  #change(change: Change): void {
    this.#changes = [...this.#changes, change]
    this.told.tell()
    void this.#go()
  }

  /** Reads what is kept and writes what was changed since. What fails is tried again later. */
  async #go(): Promise<void> {
    const turn = {}
    this.#turn = turn
    this.#stop()
    const keeper = this.#keeper
    const person = this.#person
    if (keeper === null) return
    for (let tries = 0; tries < TRIES; tries += 1) {
      const read = await answerOf(() => keeper.read(NAME))
      if (this.#turn !== turn) return
      if (read.kind === 'failed') break
      this.#rows = rowsIn(read.value)
      const changes = this.#changes
      this.told.tell()
      if (changes.length === 0) return
      const value = JSON.stringify({ format: FORMAT, rows: this.#now() })
      const written = await answerOf(() => keeper.write(NAME, value, read.revision))
      if (this.#person !== person) return
      if (written.kind === 'written') {
        this.#rows = rowsIn(value)
        this.#changes = this.#changes.filter(change => !changes.includes(change))
        return
      }
      if (this.#turn !== turn) return
      if (written.kind === 'failed') break
    }
    this.#stop = this.#after(READ_AGAIN_MS, () => void this.#go())
  }

  close(): void {
    this.#turn = {}
    this.#stop()
  }
}
