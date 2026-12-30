import {
  askedBlock,
  endingOf,
  endingText,
  openBlock,
  type LongRunOutcome,
  type LongRunRead,
  type LongRunTelling,
  type Ends,
} from '@omne-harness/long-run-contract'
import { done, UNAVAILABLE } from './answers.ts'
import type { Books } from './books.ts'
import type { Deps } from './deps.ts'

const ATTEMPTS = 3
const PASS: Ends = { kind: 'pass' }

/** What the system tells the work of a line. Nothing is read for a line that has no book. */
export function createTelling(
  deps: Deps,
  books: Books,
): LongRunTelling &
  Readonly<{ forget(tenant: string): void; opened(tenant: string, line: string): void }> {
  const known = new Map<string, Promise<LongRunRead<Set<string>>>>()

  function lines(tenant: string): Promise<LongRunRead<Set<string>>> {
    const held = known.get(tenant)
    if (held !== undefined) return held
    const read = deps.store.lines(tenant).then(answer => {
      if (answer.kind === 'read') return { kind: 'read' as const, value: new Set(answer.value) }
      known.delete(tenant)
      return answer
    })
    known.set(tenant, read)
    return read
  }

  async function looked(
    tenant: string,
    session: string,
    check: string,
  ): Promise<LongRunOutcome<Ends> | 'again'> {
    const read = await deps.store.load(tenant, session, null)
    if (read.kind !== 'read') return UNAVAILABLE
    const { book } = read.value
    if (book === null) return done(PASS)
    const since = await deps.history.since(tenant, session, book.head.through, true)
    if (since.kind !== 'read') return UNAVAILABLE
    const now = await books.asked(tenant, books.caughtUp(book, since.value))
    const { ending, head } = endingOf(now, {
      check,
      now: deps.clock.now(),
      limit: deps.limits.sendsOn,
    })
    const saved = await books.save(tenant, book, { ...now, head })
    if (saved === 'stale') return 'again'
    if ('kind' in saved || 'recalled' in saved) return UNAVAILABLE
    if (ending.kind !== 'send-on') {
      await books.owed.settle(tenant, saved)
      return done(PASS)
    }
    const text = endingText(ending.stands, await books.quotes(tenant, session, saved))
    const request = `ending/${check}`
    const sent = await deps.sessions
      .tell(tenant, { session, request, text, about: 'ending' })
      .catch(() => 'unknown' as const)
    if (sent === 'unknown') return UNAVAILABLE
    return done(sent === 'sent' ? { kind: 'send-on', text } : PASS)
  }

  return {
    lines,
    forget: tenant => void known.delete(tenant),
    opened(tenant, line) {
      void known.get(tenant)?.then(read => read.kind === 'read' && read.value.add(line))
    },
    async told(tenant, session) {
      const open = await lines(tenant)
      if (open.kind !== 'read') return open
      if (!open.value.has(session)) return { kind: 'read', value: null }
      const read = await books.current(tenant, session, false)
      if (read.kind !== 'read') return read
      const book = read.value
      if (book === null) return { kind: 'read', value: null }
      const now = deps.clock.now()
      const quotes = await books.quotes(tenant, session, book)
      return {
        kind: 'read',
        value: { asked: askedBlock(book, now), open: openBlock(book, quotes, now) },
      }
    },
    async ending(caller, { session, check }) {
      const open = await lines(caller.tenant)
      if (open.kind !== 'read') return UNAVAILABLE
      if (!open.value.has(session)) return done(PASS)
      const stop = await books.barred(caller, session, 'end')
      if (stop !== null) return stop
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        const answer = await looked(caller.tenant, session, check)
        if (answer !== 'again') return answer
      }
      return UNAVAILABLE
    },
  }
}
