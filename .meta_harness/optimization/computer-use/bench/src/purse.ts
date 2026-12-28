/** One request that was let through. `most` is set aside until it is known what it cost. */
export type Ticket = Readonly<{ id: number; run: string; most: number }>
/** What one request cost as the provider told it; null where it told nothing. */
export type Spent = Readonly<{ run: string; cost: number | null; counted: number }>

/**
 * The money of a series of runs. Nothing is let through that could take it over its limit, and what nobody told the cost
 * of counts as the most it could have been.
 */
export class Purse {
  readonly #limit: number
  readonly #each: number
  readonly #byRun = new Map<string, number>()
  readonly #open = new Map<number, Ticket>()
  #counted = 0
  #next = 0

  /** `each` holds for every run by itself. */
  constructor(limit: number, before: readonly Omit<Spent, 'cost'>[] = [], each = limit) {
    if (!(limit >= 0) || !(each >= 0)) throw new Error('a purse needs a limit')
    this.#limit = limit
    this.#each = each
    for (const { run, counted } of before) this.#counts(run, counted)
  }

  #counts(run: string, counted: number): void {
    this.#counted += counted
    this.#byRun.set(run, (this.#byRun.get(run) ?? 0) + counted)
  }
  #asideFor(run: string): number {
    return [...this.#open.values()].reduce((sum, one) => sum + (one.run === run ? one.most : 0), 0)
  }

  get counted(): number {
    return this.#counted
  }
  get aside(): number {
    return [...this.#open.values()].reduce((sum, { most }) => sum + most, 0)
  }

  /** Null where it would not fit any more. */
  take(run: string, most: number): Ticket | null {
    if (!(most > 0)) throw new Error('a request may cost something')
    if (this.#counted + this.aside + most > this.#limit) return null
    if ((this.#byRun.get(run) ?? 0) + this.#asideFor(run) + most > this.#each) return null
    const ticket = { id: (this.#next += 1), run, most }
    this.#open.set(ticket.id, ticket)
    return ticket
  }

  settle(ticket: Ticket, cost: number | null): Spent {
    if (!this.#open.delete(ticket.id)) throw new Error('a request is settled once')
    const counted = cost ?? ticket.most
    this.#counts(ticket.run, counted)
    return { run: ticket.run, cost, counted }
  }
}

type Usage = Readonly<{ cost?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown }>

/** The usage told last in an answer: one body, or the lines of a stream. */
export function usageIn(body: string): Usage | undefined {
  const found: Usage[] = []
  const look = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return
    const { usage, message, response } = value as Record<string, unknown>
    if (usage !== null && typeof usage === 'object') found.push(usage)
    look(message)
    look(response)
  }
  const texts = body.trimStart().startsWith('{')
    ? [body]
    : body.split('\n').flatMap(line => (line.startsWith('data:') ? [line.slice(5)] : []))
  for (const text of texts)
    try {
      look(JSON.parse(text))
    } catch {
      // The end of a stream and its keep-alives are no JSON.
    }
  return found.length === 0 ? undefined : Object.assign({}, ...found)
}

export function costIn(body: string): number | null {
  const cost = usageIn(body)?.cost
  return typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? cost : null
}
