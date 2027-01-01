import {
  againstOf,
  againstRequest,
  wordsToHold,
  type Against,
  type Book,
  type Done,
  type LongRunCaller,
  type LongRunOutcome,
  type Quotes,
} from '@omne-harness/long-run-contract'
import type { Books } from './books.ts'
import type { Deps } from './deps.ts'

const NONE: readonly Against[] = []

/** Holds what was just written down against all the person said. It only adds to what the agent is told: whatever goes wrong here, the write stands as it is. */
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
    operation: string,
    { book, touched }: Done,
  ): Promise<readonly Against[]> {
    if (holding === undefined) return NONE
    const fresh = book.asks.filter(
      ask =>
        touched.includes(`R${ask.no}`) &&
        ask.holds !== true &&
        ask.standing.kind === 'open' &&
        ask.since === book.head.through,
    )
    if (fresh.length === 0) return NONE
    const quotes = await said(caller.tenant, book)
    const request = againstRequest(fresh, quotes)
    if (request === null) return NONE
    const session = book.head.line
    const answers = await holding.ask(caller, { session, identity: operation, request })
    return answers === null ? NONE : againstOf(answers, quotes, holding.line)
  }

  return async (
    caller: LongRunCaller,
    operation: string,
    outcome: LongRunOutcome<Done>,
  ): Promise<LongRunOutcome<Done>> => {
    if (outcome.kind !== 'done' || outcome.recalled) return outcome
    const found = await against(caller, operation, outcome.value).catch(() => NONE)
    return found.length === 0
      ? outcome
      : { ...outcome, value: { ...outcome.value, against: found } }
  }
}
