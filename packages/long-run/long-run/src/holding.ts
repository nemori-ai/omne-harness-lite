import {
  againstOf,
  againstRequest,
  askIdOf,
  letsOf,
  saidAlready,
  wordsToHold,
  type Against,
  type Ask,
  type AskId,
  type Book,
  type Done,
  type LongRunCaller,
  type LongRunOutcome,
  type Quotes,
  type Recording,
} from '@omne-harness/long-run-contract'
import type { Books } from './books.ts'
import type { Deps } from './deps.ts'

const NONE: readonly Against[] = []
type Written = Readonly<{ session: string; operation: string; recording: Recording }>

/** Holds asks against all the person said. Whatever goes wrong here, a write is as it would be without it. */
export function createHolding({ store, holding }: Deps, books: Books) {
  async function said(tenant: string, { head }: Book): Promise<Quotes> {
    const numbers = wordsToHold(head.words)
    const from = numbers[0]
    const to = numbers.at(-1)
    if (from === undefined || to === undefined) return {}
    const kept = await store.words(tenant, head.line, from, to)
    if (kept.kind !== 'read') return {}
    const wanted = new Set(numbers)
    const words = kept.value
      .filter(({ no }) => wanted.has(no))
      .toSorted((one, other) => one.no - other.no)
    const quotes = await books.quoted(tenant, head.line, words)
    return Object.fromEntries(words.map(({ no }) => [`W${no}`, quotes[`W${no}`]]))
  }

  async function against(
    caller: LongRunCaller,
    identity: string,
    book: Book,
    asks: readonly Ask[],
  ): Promise<readonly Against[]> {
    if (holding === undefined || asks.length === 0) return NONE
    const quotes = await said(caller.tenant, book)
    const request = againstRequest(asks, quotes)
    if (request === null) return NONE
    const answers = await holding.ask(caller, { session: book.head.line, identity, request })
    return answers === null ? NONE : againstOf(answers, quotes, holding.line)
  }

  /** What a record would loosen or drop and the person said already, so that nobody has to be asked. */
  async function free(
    caller: LongRunCaller,
    { session, operation, recording }: Written,
  ): Promise<readonly AskId[]> {
    const lets = letsOf(recording).map(({ ask }) => ask)
    if (holding === undefined || lets.length === 0) return []
    const read = await books.current(caller.tenant, session)
    if (read.kind !== 'read' || read.value === null) return []
    const book = read.value
    const mine = saidAlready(book, recording, lets)
    const asks = book.asks.filter(
      ask => mine.includes(askIdOf(ask.no)) && ask.standing.kind !== 'dropped',
    )
    const found = await against(caller, `${operation}/before`, book, asks)
    return found.map(({ ask }) => ask)
  }

  /** What was just written down and goes against a word of theirs. */
  async function told(
    caller: LongRunCaller,
    operation: string,
    outcome: LongRunOutcome<Done>,
  ): Promise<LongRunOutcome<Done>> {
    if (outcome.kind !== 'done' || outcome.recalled) return outcome
    const { book, touched } = outcome.value
    const fresh = book.asks.filter(
      ask =>
        touched.includes(askIdOf(ask.no)) &&
        ask.holds !== true &&
        ask.standing.kind === 'open' &&
        ask.since === book.head.through,
    )
    const found = await against(caller, operation, book, fresh).catch(() => NONE)
    return found.length === 0
      ? outcome
      : { ...outcome, value: { ...outcome.value, against: found } }
  }

  return {
    told,
    free: (caller: LongRunCaller, written: Written) =>
      free(caller, written).catch((): readonly AskId[] => []),
  }
}
