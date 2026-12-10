import type { JsonValue } from '@omne-harness/sql-contract'

export const MEMO_ENTRIES = 512
export const MEMO_BYTES = 8 * 1024 * 1024

type Kept = Readonly<{ output: JsonValue; bytes: number; tables: readonly string[]; at: number }>

type DomainMemo = {
  clock: number
  /** Everything read before this is no longer known to be current. */
  floor: number
  readonly written: Map<string, number>
  readonly kept: Map<string, Kept>
  bytes: number
}

function frozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const member of Object.values(value)) frozen(member)
  return Object.freeze(value)
}

/** What reads of a domain answered, kept while its one writer wrote none of the tables they read. */
export class ReadMemo {
  readonly #domains = new WeakMap<object, DomainMemo>()
  readonly #entries: number
  readonly #bytes: number

  constructor(entries: number = MEMO_ENTRIES, bytes: number = MEMO_BYTES) {
    this.#entries = entries
    this.#bytes = bytes
  }

  #of(writer: object): DomainMemo {
    let memo = this.#domains.get(writer)
    if (memo === undefined) {
      memo = { clock: 0, floor: 0, written: new Map(), kept: new Map(), bytes: 0 }
      this.#domains.set(writer, memo)
    }
    return memo
  }

  #current(memo: DomainMemo, tables: readonly string[], at: number): boolean {
    return at >= memo.floor && tables.every(table => (memo.written.get(table) ?? 0) <= at)
  }

  #drop(memo: DomainMemo, key: string): void {
    const kept = memo.kept.get(key)
    if (kept === undefined) return
    memo.kept.delete(key)
    memo.bytes -= kept.bytes
  }

  /** The moment a read begins: what it answers is kept only when nothing it read was written since. */
  begin(writer: object): number {
    return this.#of(writer).clock
  }

  get(writer: object, key: string): JsonValue | undefined {
    const memo = this.#domains.get(writer)
    const kept = memo?.kept.get(key)
    if (memo === undefined || kept === undefined) return undefined
    if (!this.#current(memo, kept.tables, kept.at)) {
      this.#drop(memo, key)
      return undefined
    }
    memo.kept.delete(key)
    memo.kept.set(key, kept)
    return kept.output
  }

  put(writer: object, key: string, read: Omit<Kept, 'output'> & { output: JsonValue }): void {
    const memo = this.#of(writer)
    this.#drop(memo, key)
    if (read.bytes > this.#bytes || !this.#current(memo, read.tables, read.at)) return
    memo.kept.set(key, { ...read, output: frozen(read.output) })
    memo.bytes += read.bytes
    for (const oldest of memo.kept.keys()) {
      if (memo.kept.size <= this.#entries && memo.bytes <= this.#bytes) break
      this.#drop(memo, oldest)
    }
  }

  /** An operation that was answered may have written these tables. */
  wrote(writer: object, tables: readonly string[]): void {
    if (tables.length === 0) return
    const memo = this.#of(writer)
    memo.clock += 1
    for (const table of tables) memo.written.set(table, memo.clock)
  }

  /** Something may have written the domain and it is not known what. */
  doubt(writer: object): void {
    const memo = this.#of(writer)
    memo.clock += 1
    memo.floor = memo.clock
    memo.kept.clear()
    memo.bytes = 0
  }
}
