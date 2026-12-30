import type { Ask, Book, Head, Item } from '@omne-harness/long-run-contract'

/** `rolled-back`: nothing was written. `unknown`: written or not, nobody can tell. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' | 'unknown' }>
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

/** What a repeat of an operation is answered: what it touched is told again, the book is read anew. */
export type Answered = Readonly<Record<string, unknown>>
/** The rows one write changes. The version it was decided on is `expected`; zero opens the book. */
export type WriteCommand = Readonly<{
  line: string
  expected: number
  head: Head
  asks: readonly Ask[]
  items: readonly Item[]
  /** When the book is to be looked at again without anybody asking: null, never. */
  due: string | null
  operation: Readonly<{ id: string; answer: Answered }> | null
}>
export type WriteResult =
  | Readonly<{ kind: 'written' | 'stale' }>
  | Readonly<{ kind: 'recalled'; answer: Answered }>
/** `answer`: what the operation asked after answered before, or null. */
export type Loaded = Readonly<{ book: Book | null; answer: Answered | null }>

export type Owing = Readonly<{ lines: readonly string[]; next: string | null }>

/** The books of the tenants, one a line. A write is one commit and stands only on the version it was decided on. */
export interface LongRunStore {
  /** The head, the asks that were not dropped and the items without an outcome. */
  load(tenant: string, line: string, operation: string | null): Promise<StoreRead<Loaded>>
  /** The version of a book, zero when the line has none. */
  version(tenant: string, line: string): Promise<StoreRead<number>>
  write(tenant: string, command: WriteCommand): Promise<StoreAnswer<WriteResult>>
  lines(tenant: string): Promise<StoreRead<readonly string[]>>
  /** The lines whose books owe something now, and when the next one will: null, not until a book is written. */
  owing(tenant: string, now: string): Promise<StoreRead<Owing>>
}

/** One tenant's books inside one storage transaction. Synchronous: it runs to completion in the storage worker. */
export interface LongRunTxn {
  version(line: string): number
  answered(line: string, operation: string): Answered | null
  put(command: WriteCommand): void
}

/** The one write: a repeat is told what it was told, and a write on another version changes nothing. */
export function commitWrite(txn: LongRunTxn, command: WriteCommand): WriteResult {
  const { line, operation, expected } = command
  const answer = operation === null ? null : txn.answered(line, operation.id)
  if (answer !== null) return { kind: 'recalled', answer }
  if (txn.version(line) !== expected) return { kind: 'stale' }
  txn.put({ ...command, head: { ...command.head, version: expected + 1 } })
  return { kind: 'written' }
}
