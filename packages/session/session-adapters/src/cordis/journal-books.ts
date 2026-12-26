import type { SqlStorage } from '@omne-harness/sql-contract'
import type { SessionJournalView } from '../journal/index.ts'

// What the journal provider of this process holds of one session at the head the store answers:
// its open view, the closed items it kept and the blocks it holds. Null while a write of its own is undecided.
export type HeldBook = Readonly<{
  view: SessionJournalView
  closed(text: string): Readonly<{ body: unknown; blocks: ReadonlyMap<string, string> }> | undefined
  block(row: string): string | undefined
}>

type Shelf = Map<string, () => HeldBook | null>

const shelves = new WeakMap<object, Shelf>()

export const bookKey = (tenantText: string, session: string): string =>
  JSON.stringify([tenantText, session])

type Shelved = Readonly<{
  key: string
  view: SessionJournalView
  published: number | null
  blobs: ReadonlyMap<string, string>
  kept: Readonly<{ peek: HeldBook['closed'] }>
}>

// Puts a book on the shelf of its storage: it answers only at the head the store answers (`current`).
export function shelve(storage: SqlStorage, book: Shelved, current: () => boolean): void {
  let shelf = shelves.get(storage.database)
  if (shelf === undefined) {
    shelf = new Map()
    shelves.set(storage.database, shelf)
  }
  const reading: HeldBook = {
    get view() {
      return book.view
    },
    closed: text => book.kept.peek(text),
    block: row => book.blobs.get(row),
  }
  shelf.set(book.key, () => (book.published !== null && current() ? reading : null))
}

export function unshelve(storage: SqlStorage, key: string): void {
  shelves.get(storage.database)?.delete(key)
}

export const heldBook = (
  storage: SqlStorage,
  tenantText: string,
  session: string,
): HeldBook | null => shelves.get(storage.database)?.get(bookKey(tenantText, session))?.() ?? null
