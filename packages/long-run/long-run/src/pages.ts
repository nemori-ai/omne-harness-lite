import {
  itemIdOf,
  landingOf,
  toldOf,
  type Book,
  type Item,
  type LongRunCaller,
  type LongRunOutcome,
  type LongRuns,
  type LongRunTelling,
  type Quotes,
  type Said,
} from '@omne-harness/long-run-contract'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Books } from './books.ts'
import type { Deps } from './deps.ts'

/** How many words of the person one page has. */
export const SAID_AT_ONCE = 50

/** What an agent opened the book with stands for everything said before it. */
const isOpening = ({ head }: Book, { no }: Item): boolean => head.openedBy === 'agent' && no === 1

const saidOf = (book: Book, item: Item, quotes: Quotes): Said => {
  const id = itemIdOf(item)
  const opening = isOpening(book, item)
  return {
    id,
    says: opening ? null : (quotes[id] ?? null),
    opening,
    became: item.became === null ? null : landingOf(item.became),
  }
}

/** A book for a person who looks at it: made from the same read as what the agent is told. */
export function createPages(
  deps: Deps,
  books: Books,
  lines: LongRunTelling['lines'],
): Pick<LongRuns, 'page' | 'said'> {
  async function shown(
    caller: LongRunCaller,
    session: string,
  ): Promise<Book | LongRunOutcome<never>> {
    const stop = await books.barred(caller, session, 'view')
    if (stop !== null) return stop
    const open = await lines(caller.tenant)
    if (open.kind !== 'read') return UNAVAILABLE
    if (!open.value.has(session)) return refused({ kind: 'not-open' })
    const read = await books.current(caller.tenant, session, false)
    if (read.kind !== 'read') return UNAVAILABLE
    return read.value ?? refused({ kind: 'not-open' })
  }

  return {
    async page(caller, session) {
      const book = await shown(caller, session)
      if ('kind' in book) return book
      const quotes = await books.quotes(caller.tenant, session, book)
      const now = deps.clock.now()
      return done({ book, quotes, now, told: toldOf(book, quotes, now) })
    },
    async said(caller, { session, before }) {
      const book = await shown(caller, session)
      if ('kind' in book) return book
      const to = Math.min(book.head.words, (before ?? Infinity) - 1)
      const from = Math.max(1, to - SAID_AT_ONCE + 1)
      const kept = await deps.store.words(caller.tenant, session, from, to)
      if (kept.kind !== 'read') return UNAVAILABLE
      const known = new Set(kept.value.map(({ no }) => no))
      // What was said since the last write has its number, and is in no row yet.
      const since = book.items.filter(
        ({ kind, no }) => kind === 'word' && no >= from && no <= to && !known.has(no),
      )
      const words = [...kept.value, ...since].sort((one, other) => other.no - one.no)
      const quotes = await books.quoted(
        caller.tenant,
        session,
        words.filter(item => !isOpening(book, item)),
      )
      return done({
        said: words.map(item => saidOf(book, item, quotes)),
        before: from > 1 ? from : null,
      })
    },
  }
}
