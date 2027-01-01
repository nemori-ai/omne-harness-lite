import {
  askingCalls,
  dueOf,
  elapse,
  forsake,
  take,
  type Ask,
  type AskId,
  type Book,
  type Done,
  type Item,
  type LongRunCaller,
  type LongRunOutcome,
  type LongRunRead,
  type Quotes,
} from '@omne-harness/long-run-contract'
import { done, notWritten, refused, UNAVAILABLE, UNKNOWN, type NoBasis } from './answers.ts'
import type { Deps } from './deps.ts'
import { createOwed } from './owed.ts'
import type { LongRunAction } from './ports.ts'
import type { Answered } from './store.ts'

const ATTEMPTS = 3
type Told = Pick<Done, 'touched' | 'lets' | 'lifted'>
export type Decided =
  | (Readonly<{ kind: 'next'; book: Book }> & Told)
  | Readonly<{ kind: 'stands'; book: Book; lifted: Done['lifted'] }>
  | LongRunOutcome<never>
type Bar = Exclude<LongRunOutcome<never>, { kind: 'done' }>

const changedAsks = (before: Book | null, after: Book): readonly Ask[] => {
  const known = new Map(before?.asks.map(ask => [ask.no, ask]))
  return after.asks.filter(ask => known.get(ask.no) !== ask)
}
const changedItems = (before: Book | null, after: Book) =>
  after.items.filter(item => !(before?.items.includes(item) ?? false))

/** What every operation on a book is made of: the entrance, the read with what came since, and the write on the version that was read. */
export function createBooks(deps: Deps) {
  const { store, history, clock } = deps
  const owed = createOwed(deps, { save })

  async function barred(
    caller: LongRunCaller,
    session: string,
    action: LongRunAction,
  ): Promise<Bar | null> {
    const answer = await Promise.resolve()
      .then(() => deps.authority.decide(caller, session, action))
      .catch(() => 'unavailable' as const)
    if (answer === 'unavailable') return UNAVAILABLE
    return answer === 'denied' ? refused({ kind: 'denied' }) : null
  }

  /** Writes a book over the one it was made from. `stale`: somebody wrote meanwhile. */
  async function save(
    tenant: string,
    before: Book | null,
    after: Book,
    operation: Readonly<{ id: string; answer: Answered }> | null = null,
  ): Promise<Book | 'stale' | Readonly<{ recalled: Answered }> | NoBasis | typeof UNKNOWN> {
    const expected = before?.head.version ?? 0
    const { head } = after
    const owes = head.stuck || head.stops.length > 0
    const written = await store.write(tenant, {
      line: head.line,
      expected,
      head,
      asks: changedAsks(before, after),
      items: changedItems(before, after),
      due: owes ? clock.now() : dueOf(after),
      operation,
    })
    if (written.kind === 'unknown') return UNKNOWN
    if (written.kind === 'rolled-back') return notWritten(written)
    if (written.value.kind === 'stale') return 'stale'
    if (written.value.kind === 'recalled') return { recalled: written.value.answer }
    try {
      deps.changes?.changed(tenant, head.line)
    } catch {
      // Whoever watches reads again on their own: a change that is not told loses nothing.
    }
    const items = after.items.filter(item => item.became === null)
    return { ...after, head: { ...head, version: expected + 1 }, items }
  }

  async function settle(
    tenant: string,
    session: string,
    operation: string,
    decide: (book: Book | null) => Promise<Decided>,
  ): Promise<LongRunOutcome<Done>> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const read = await store.load(tenant, session, operation)
      if (read.kind !== 'read') return UNAVAILABLE
      const { book, answer } = read.value
      if (answer !== null && book !== null)
        return done({ book, ...(answer as unknown as Told) }, true)
      const decided = await decide(book)
      if (decided.kind === 'stands')
        return done({ book: decided.book, touched: [], lets: [], lifted: decided.lifted }, true)
      if (decided.kind !== 'next') return decided
      const { touched, lets, lifted } = decided
      const told: Told = { touched, lets, lifted }
      const saved = await save(tenant, book, decided.book, { id: operation, answer: told })
      if (saved === 'stale') continue
      if ('kind' in saved) return saved
      if ('recalled' in saved) continue
      return done({ book: await owed.settle(tenant, saved), ...told })
    }
    return UNAVAILABLE
  }

  /** An operation on an open book. It decides on the book with everything in it that was said and written up to now. */
  function change(
    tenant: string,
    session: string,
    operation: string,
    decide: (book: Book, at: string) => Promise<Decided>,
  ): Promise<LongRunOutcome<Done>> {
    return settle(tenant, session, operation, async book => {
      if (book === null) return refused({ kind: 'not-open' })
      const since = await history.since(tenant, session, book.head.through, true)
      if (since.kind !== 'read') return UNAVAILABLE
      return decide(caughtUp(book, since.value), since.value.at)
    })
  }

  const caughtUp = (
    book: Book,
    { seen, at }: Readonly<{ seen: Parameters<typeof take>[1]; at: string }>,
  ) => {
    const taken = take(elapse(book, clock.now()).book, seen)
    return { ...taken, head: { ...taken.head, through: at } }
  }

  /** The book without the questions nobody can answer any more. What cannot be told of a call leaves its ask with the person. */
  async function asked(tenant: string, book: Book): Promise<Book> {
    const calls = askingCalls(book)
    if (calls.length === 0) return book
    const ended = await deps.calls
      .ended(tenant, book.head.line, calls)
      .catch(() => ({ kind: 'unavailable' }) as const)
    return ended.kind === 'read' ? forsake(book, ended.value) : book
  }

  /** The book as it stands with everything up to now in it; nothing is written. */
  async function current(
    tenant: string,
    session: string,
    writes = true,
  ): Promise<LongRunRead<Book | null>> {
    const read = await store.load(tenant, session, null)
    if (read.kind !== 'read') return read
    const { book } = read.value
    if (book === null) return { kind: 'read', value: null }
    const since = await history.since(tenant, session, book.head.through, writes)
    if (since.kind !== 'read') return since
    return { kind: 'read', value: caughtUp(book, since.value) }
  }

  function quoted(tenant: string, session: string, words: readonly Item[]): Promise<Quotes> {
    if (words.length === 0) return Promise.resolve({})
    return history
      .quote(tenant, session, Object.fromEntries(words.map(({ no, at }) => [`W${no}`, at])))
      .catch(() => ({}))
  }
  const quotes = (tenant: string, session: string, { items }: Book): Promise<Quotes> =>
    quoted(
      tenant,
      session,
      items.filter(item => item.kind === 'word' && item.became === null),
    )

  return { barred, settle, change, current, quotes, quoted, save, caughtUp, asked, owed }
}
export type Books = ReturnType<typeof createBooks>
export type { AskId }
