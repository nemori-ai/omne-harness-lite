import {
  answer,
  bookOf,
  hand,
  letsOf,
  meet,
  record,
  take,
  takeOlder,
  type AskId,
  type Book,
  type Done,
  type LongRunCaller,
  type LongRunOutcome,
  type LongRunRefusal,
  type LongRuns,
  type Offered,
  type Proof,
  type Wrote,
} from '@omne-harness/long-run-contract'
import type { Deps } from './deps.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Books, Decided } from './books.ts'
import { createPages } from './pages.ts'
import { createHolding } from './holding.ts'
import type { Telling } from './telling.ts'

/** The operations of the books. Each reads the book, takes in what was said and written since, decides, and writes on the version it read. */
export function createOperations(
  deps: Deps,
  books: Books,
  { lines, opened: opens }: Pick<Telling, 'lines' | 'opened'>,
): LongRuns {
  const holding = createHolding(deps, books)
  const decidedOf = (wrote: Wrote, more: Partial<Done> = {}): Decided =>
    'refused' in wrote
      ? refused(wrote.refused)
      : { kind: 'next', ...wrote.ok, lets: more.lets ?? [], lifted: more.lifted ?? null }

  /** Evidence comes from calls made after the ask began to say what it says now. */
  async function proofs(
    tenant: string,
    session: string,
    book: Book,
    offered: readonly Offered[],
  ): Promise<readonly Proof[] | LongRunOutcome<never>> {
    const found: Proof[] = []
    for (const { ask: id, saw, again, calls } of offered) {
      const ask = book.asks.find(({ no }) => `R${no}` === id)
      if (calls.length === 0 && again !== null) return refused({ kind: 'no-call', ask: id })
      if (ask === undefined || calls.length === 0) {
        found.push({ ask: id, evidence: { saw, again, calls: [], paths: [] } })
        continue
      }
      const cited = await deps.calls.cited(tenant, session, calls, ask.since)
      if (cited.kind !== 'read') return UNAVAILABLE
      const missing = calls.filter(call => !cited.value.some(({ given }) => given === call))
      if (missing.length > 0) return refused(await whyMissing(tenant, session, id, missing))
      const paths = [...new Set(cited.value.flatMap(call => call.paths))]
      const refs = cited.value.map(call => call.ref)
      found.push({ ask: id, evidence: { saw, again, calls: refs, paths } })
    }
    return found
  }

  /** What keeps the person from being asked here, or null. */
  async function unasked(tenant: string, session: string): Promise<LongRunOutcome<never> | null> {
    const kind = await deps.sessions.kind(tenant, session)
    if (kind.kind !== 'read') return UNAVAILABLE
    return kind.value === 'unattended' ? refused({ kind: 'nobody-attends' }) : null
  }

  async function whyMissing(
    tenant: string,
    session: string,
    ask: AskId,
    calls: readonly string[],
  ): Promise<LongRunRefusal> {
    const ever = await deps.calls.cited(tenant, session, calls, deps.beginning(session))
    const known = ever.kind === 'read' ? ever.value.map(({ given }) => given) : []
    const unknown = calls.filter(call => !known.includes(call))
    return unknown.length === 0
      ? { kind: 'calls-before', ask, calls }
      : { kind: 'calls-unknown', ask, calls: unknown }
  }

  async function opened(
    caller: LongRunCaller,
    { session, operation, call, asks }: Parameters<LongRuns['open']>[1],
  ): Promise<LongRunOutcome<Done>> {
    const { tenant } = caller
    const kind = await deps.sessions.kind(tenant, session)
    if (kind.kind !== 'read') return UNAVAILABLE
    if (kind.value === 'archived') return refused({ kind: 'archived' })
    if (kind.value === 'unattended' && call !== null) return refused({ kind: 'nobody-attends' })
    if (kind.value !== 'conversation' && kind.value !== 'unattended')
      return refused({ kind: 'not-a-conversation' })
    const by = call === null ? 'person' : 'agent'
    const lifted = await deps.handoffs.lift(
      tenant,
      session,
      call === null ? { person: caller.subject } : { call },
    )
    const answer = await books.settle(tenant, session, operation, async book => {
      if (book !== null) return { kind: 'stands', book, lifted }
      const read = await deps.history.since(tenant, session, null, false)
      if (read.kind !== 'read') return UNAVAILABLE
      const { at, seen } = read.value
      const first = bookOf({ line: session, by, at: deps.clock.now(), through: at })
      if (asks.length === 0)
        return decidedOf({ ok: { book: takeOlder(first, seen), touched: [] } }, { lifted })
      const words = take(first, [{ kind: 'word', at }])
      return decidedOf(record(words, { words: 'new', asks }, at), { lifted })
    })
    if (answer.kind === 'done') opens(tenant, session)
    return answer
  }

  return {
    ...createPages(deps, books, lines),
    async open(caller, input) {
      return (await books.barred(caller, input.session, 'open')) ?? opened(caller, input)
    },
    async record(caller, { session, operation, recording }) {
      const stop = await books.barred(caller, session, 'write')
      if (stop !== null) return stop
      const said = await holding.free(caller, { session, operation, recording })
      const lets = letsOf(recording, said)
      const bar = lets.length === 0 ? null : await unasked(caller.tenant, session)
      if (bar !== null) return bar
      const wrote = await books.change(caller.tenant, session, operation, async (book, at) =>
        decidedOf(record(book, recording, at, said), { lets }),
      )
      return holding.told(caller, operation, wrote)
    },
    async meet(caller, { session, operation, proofs: offered }) {
      const stop = await books.barred(caller, session, 'write')
      if (stop !== null) return stop
      const { tenant } = caller
      return books.change(tenant, session, operation, async book => {
        const found = await proofs(tenant, session, book, offered)
        return 'kind' in found ? found : decidedOf(meet(book, found))
      })
    },
    async wait(caller, { session, operation, hands }) {
      const stop = await books.barred(caller, session, 'write')
      if (stop !== null) return stop
      const asks = hands.some(({ wait }) => wait?.for === 'person')
      const bar = asks ? await unasked(caller.tenant, session) : null
      if (bar !== null) return bar
      return books.change(caller.tenant, session, operation, async book =>
        decidedOf(hand(book, hands)),
      )
    },
    async answered(caller, { session, call, replies }) {
      const stop = await books.barred(caller, session, 'write')
      if (stop !== null) return stop
      return books.change(caller.tenant, session, `answer/${call}`, async (book, at) =>
        decidedOf(answer(book, call, replies, at)),
      )
    },
    async view(caller, session) {
      const stop = await books.barred(caller, session, 'view')
      if (stop !== null) return stop
      const { tenant } = caller
      const now = deps.clock.now()
      const read = await books.current(tenant, session)
      if (read.kind !== 'read') return UNAVAILABLE
      if (read.value === null) return refused({ kind: 'not-open' })
      const book = read.value
      return done({ book, quotes: await books.quotes(tenant, session, book), now })
    },
  }
}
