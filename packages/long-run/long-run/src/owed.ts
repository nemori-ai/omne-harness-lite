import { askLine, elapse, standsOf, stuckText, type Book } from '@omne-harness/long-run-contract'
import type { Deps } from './deps.ts'

type Save = (
  tenant: string,
  before: Book,
  after: Book,
) => Promise<Book | 'stale' | Readonly<{ recalled: unknown }> | Readonly<{ kind: string }>>

/** What a book owes once it is written: calls to stop, the notice that the work stopped, a time that came. What cannot be handed over now stays owed. */
export function createOwed(deps: Deps, { save }: Readonly<{ save: Save }>) {
  const unknown = () => 'unknown' as const

  async function kept(tenant: string, before: Book, after: Book): Promise<Book> {
    const saved = await save(tenant, before, after)
    return typeof saved === 'object' && 'head' in saved ? saved : before
  }

  async function stopped(tenant: string, book: Book): Promise<Book> {
    const { line, stops } = book.head
    if (stops.length === 0) return book
    const left: string[] = []
    for (const call of stops) {
      const answer = await deps.calls.stop(tenant, line, call).catch(unknown)
      if (answer === 'unknown') left.push(call)
    }
    return left.length === stops.length
      ? book
      : kept(tenant, book, { ...book, head: { ...book.head, stops: left } })
  }

  async function told(tenant: string, book: Book): Promise<Book> {
    const { line, stuck, version } = book.head
    if (!stuck) return book
    const at = deps.clock.now()
    const stands = standsOf(book, at)
    const words = stands.items.flatMap(({ id, item }) =>
      item.kind === 'word' ? [[id, item.at]] : [],
    )
    const quotes = await deps.history
      .quote(tenant, line, Object.fromEntries(words) as Record<string, string>)
      .catch(() => ({}))
    const text = stuckText(stands, quotes)
    const input = { session: line, id: `${line}/${String(version)}`, text, at }
    const answer = await deps.notices.stuck(tenant, input).catch(unknown)
    return answer === 'unknown'
      ? book
      : kept(tenant, book, { ...book, head: { ...book.head, stuck: false } })
  }

  /** The time an ask waited for came: the line is told, and the ask is with the agent again. */
  async function woken(tenant: string, book: Book): Promise<Book> {
    const after = elapse(book, deps.clock.now())
    if (after.touched.length === 0) return book
    const { line } = book.head
    const rows = standsOf(after.book, deps.clock.now()).open
    const due = rows.filter(row => after.touched.includes(row.id))
    const text = `The time these waited for came. They are with you again:\n${due.map(row => `  ${askLine(row)}`).join('\n')}`
    const until = due.map(({ ask }) => JSON.stringify(ask.standing)).join('/')
    const request = `due/${line}/${after.touched.join(',')}/${until}`
    const answer = await deps.sessions
      .tell(tenant, { session: line, request, text, about: 'due' })
      .catch(unknown)
    return answer === 'unknown' ? book : kept(tenant, book, after.book)
  }

  return {
    async settle(tenant: string, book: Book): Promise<Book> {
      const left = await told(tenant, await stopped(tenant, book))
      if (left.head.stuck || left.head.stops.length > 0) deps.hints.wake(tenant)
      return left
    },
    /** Answers when the tenant is to be looked at again: null, not until a book is written. */
    async reconcile(tenant: string): Promise<string | null> {
      const owing = await deps.store.owing(tenant, deps.clock.now())
      if (owing.kind !== 'read') return deps.clock.now()
      const { lines, next } = owing.value
      for (const line of lines) {
        const read = await deps.store.load(tenant, line, null)
        if (read.kind !== 'read' || read.value.book === null) continue
        await told(tenant, await stopped(tenant, await woken(tenant, read.value.book)))
      }
      return lines.length > 0 ? deps.clock.now() : next
    },
  }
}
