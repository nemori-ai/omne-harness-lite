import {
  askIdOf,
  itemIdOf,
  type Ask,
  type AskId,
  type Book,
  type Evidence,
  type Item,
  type ItemId,
  type Let,
  type Standing,
  type Wait,
} from './values.ts'

export type Refusal =
  | Readonly<{ kind: 'no-such-item'; item: string; have: readonly ItemId[] }>
  | Readonly<{ kind: 'no-such-ask'; ask: string; have: readonly AskId[] }>
  | Readonly<{
      kind: 'dropped' | 'with-the-person' | 'not-asked' | 'not-waiting' | 'holds'
      ask: AskId
    }>
  | Readonly<{ kind: 'nothing-said' }>
  | Readonly<{ kind: 'nobody-said'; asks: readonly AskId[] }>
  | Readonly<{ kind: 'calls-before' | 'calls-unknown'; ask: AskId; calls: readonly string[] }>

export type Written = Readonly<{ book: Book; touched: readonly AskId[] }>
export type Wrote = Readonly<{ ok: Written }> | Readonly<{ refused: Refusal }>

export type Change = Readonly<{ ask: AskId; says: string; looser?: true | undefined }>
export type Recording = Readonly<{
  words: 'new' | readonly ItemId[]
  asks?: readonly Readonly<{ says: string; holds?: true | undefined }>[] | undefined
  changes?: readonly Change[] | undefined
  drops?: readonly AskId[] | undefined
  reopens?: readonly Readonly<{ ask: AskId; why: string }>[] | undefined
  answers?: readonly AskId[] | undefined
  aside?: string | undefined
  next?: readonly Readonly<{ ask: AskId; says: string }>[] | undefined
}>
export type Proof = Readonly<{ ask: AskId; evidence: Evidence }>

export const ANSWERED_IN_WORDS = 'the person answered in the conversation'
export const CLOSED_UNANSWERED = 'the question was closed without an answer'

const OPEN: Standing = { kind: 'open', back: null }

function draftOf(book: Book) {
  const asks = new Map(book.asks.map(ask => [askIdOf(ask.no), ask]))
  const touched = new Set<AskId>()
  let refused: Refusal | null = null
  const refuse = (why: Refusal): null => {
    refused ??= why
    return null
  }
  return {
    asks,
    touched: () => [...touched],
    refuse,
    put(ask: Ask): void {
      const id = askIdOf(ask.no)
      asks.set(id, ask)
      touched.add(id)
    },
    standing(id: AskId): Ask | null {
      const ask = asks.get(id)
      if (ask === undefined)
        return refuse({ kind: 'no-such-ask', ask: id, have: standingIds(book) })
      return ask.standing.kind === 'dropped' ? refuse({ kind: 'dropped', ask: id }) : ask
    },
    ended(more: Partial<Book['head']>, items: readonly Item[]): Wrote {
      if (refused !== null) return { refused }
      const head = { ...book.head, ...more }
      return { ok: { book: { head, asks: [...asks.values()], items }, touched: [...touched] } }
    },
  }
}
type Draft = ReturnType<typeof draftOf>

export const standingIds = ({ asks }: Pick<Book, 'asks'>): readonly AskId[] =>
  asks.filter(ask => ask.standing.kind !== 'dropped').map(ask => askIdOf(ask.no))

const askedIn = ({ standing }: Ask): readonly string[] =>
  standing.kind === 'waits' && standing.wait.for === 'person' ? [standing.wait.call] : []

function reworded(ask: Ask, says: string, at: string): Ask {
  return {
    ...ask,
    says,
    was: ask.says,
    revision: ask.revision + 1,
    since: at,
    standing: OPEN,
  }
}

/** Whether the person said this word, and it has its outcome already. */
const wasSaid = ({ head }: Book, id: ItemId): boolean =>
  id.startsWith('W') && Number(id.slice(1)) <= head.words

/** The items a record is about. An ask may be changed or dropped on the ground of any word of the person: one that has its outcome keeps it, and is no item here. */
function meant(
  book: Book,
  { words, changes = [], drops = [] }: Recording,
): readonly Item[] | Refusal {
  const open = book.items.filter(item => item.became === null)
  if (words === 'new') return open.filter(item => item.older !== true)
  const byId = new Map(book.items.map(item => [itemIdOf(item), item]))
  const mayRest = changes.length + drops.length > 0
  const missing = words.find(id => !byId.has(id) && !(mayRest && wasSaid(book, id)))
  return missing === undefined
    ? words.flatMap(id => byId.get(id) ?? [])
    : { kind: 'no-such-item', item: missing, have: open.map(itemIdOf) }
}

const restsOnWords = (book: Book, { words }: Recording, items: readonly Item[]): boolean =>
  items.some(({ kind }) => kind === 'word') ||
  (words !== 'new' && words.some(id => wasSaid(book, id)))

/** What needs no card: an ask that went against their words (`over`), loosened or dropped on the ground of their words. The person said it already; to ask them again would only hold the work up. A rule is always theirs to let go. */
export function saidAlready(
  book: Book,
  given: Recording,
  over: readonly AskId[],
): readonly AskId[] {
  const items = meant(book, given)
  if ('kind' in items || !restsOnWords(book, given, items)) return []
  const rules = book.asks.filter(ask => ask.holds === true).map(ask => askIdOf(ask.no))
  return over.filter(id => !rules.includes(id))
}

const saysNothing = ({ words: _words, next: _next, ...said }: Recording): boolean =>
  Object.values(said).every(part => part === undefined || part.length === 0)

/** A tightening stands at once, and so does what the person said already; what else loosens or drops an ask stays as it was until they let it. */
function apply(
  draft: Draft,
  given: Recording,
  at: string,
  said: readonly AskId[],
): readonly string[] {
  const stops: string[] = []
  const edit = (id: AskId, next: (ask: Ask) => Ask) => {
    const ask = draft.standing(id)
    if (ask === null) return
    stops.push(...askedIn(ask))
    draft.put(next(ask))
  }
  for (const id of given.answers ?? []) {
    const ask = draft.standing(id)
    if (ask !== null && askedIn(ask).length === 0) draft.refuse({ kind: 'not-asked', ask: id })
    if (ask !== null) edit(id, answeredInWords)
  }
  for (const { ask, says, looser } of given.changes ?? [])
    if (looser !== true || said.includes(ask)) edit(ask, before => reworded(before, says, at))
  for (const { ask, why } of given.reopens ?? []) {
    if (draft.asks.get(ask)?.holds === true) draft.refuse({ kind: 'holds', ask })
    edit(ask, before => ({
      ...before,
      since: at,
      standing: { kind: 'open', back: { by: 'person', why } },
    }))
  }
  for (const id of given.drops ?? [])
    if (said.includes(id)) edit(id, before => ({ ...before, standing: { kind: 'dropped' } }))
  return stops
}

function answeredInWords(ask: Ask): Ask {
  const back = { by: 'person', why: ANSWERED_IN_WORDS } as const
  return { ...ask, standing: { kind: 'open', back } }
}

/** Says what words and changes became. Everything of one record stands together or not at all. `at`: the place in the history it is made from. `said`: what `saidAlready` gave for it. */
export function record(
  book: Book,
  given: Recording,
  at: string,
  said: readonly AskId[] = [],
): Wrote {
  const items = meant(book, given)
  if ('kind' in items) return { refused: items as Refusal }
  if (saysNothing(given) && (given.next === undefined || items.length > 0))
    return { refused: { kind: 'nothing-said' } }
  const unasked = (given.changes ?? []).filter(({ looser }) => looser !== true)
  if (unasked.length > 0 && !restsOnWords(book, given, items))
    return { refused: { kind: 'nobody-said', asks: unasked.map(({ ask }) => ask) } }
  const draft = draftOf(book)
  const stops = apply(draft, given, at, said)
  const added = (given.asks ?? []).map(({ says, holds }, index): Ask => {
    const no = book.head.asks + index + 1
    const ask: Ask = { no, says, was: null, revision: 1, since: at, next: null, standing: OPEN }
    return holds === true ? { ...ask, holds } : ask
  })
  for (const ask of added) draft.put(ask)
  const lets = letsOf(given, said).map(({ ask }) => draft.standing(ask))
  for (const { ask, says } of given.next ?? []) {
    const before = draft.standing(ask)
    if (before !== null) draft.put({ ...before, next: says })
  }
  const became = becameOf(given, added, lets)
  const done = new Set(items)
  return draft.ended(
    { asks: book.head.asks + added.length, stops: [...book.head.stops, ...stops] },
    book.items.map(item => (done.has(item) ? { ...item, became } : item)),
  )
}

function becameOf(given: Recording, added: readonly Ask[], lets: readonly (Ask | null)[]): string {
  const ids = [
    ...added.map(ask => askIdOf(ask.no)),
    ...(given.changes ?? []).map(change => change.ask),
    ...lets.flatMap(ask => (ask === null ? [] : [askIdOf(ask.no)])),
    ...(given.drops ?? []),
    ...(given.reopens ?? []).map(({ ask }) => ask),
    ...(given.answers ?? []),
  ]
  return [[...new Set(ids)].join(' '), given.aside ?? ''].filter(part => part !== '').join('; ')
}

/** What a record has to ask the person for, without what they said already. */
export const letsOf = (
  given: Pick<Recording, 'changes' | 'drops'>,
  said: readonly AskId[] = [],
): readonly Readonly<{ ask: AskId; lets: Let }>[] =>
  [
    ...(given.changes ?? []).flatMap(({ ask, says, looser }) =>
      looser === true ? [{ ask, lets: { kind: 'looser', says } as const }] : [],
    ),
    ...(given.drops ?? []).map(ask => ({ ask, lets: { kind: 'drop' } as const })),
  ].filter(({ ask }) => !said.includes(ask))

export function meet(book: Book, proofs: readonly Proof[]): Wrote {
  const draft = draftOf(book)
  for (const { ask: id, evidence } of proofs) {
    const ask = draft.standing(id)
    if (ask === null) continue
    if (ask.holds === true) draft.refuse({ kind: 'holds', ask: id })
    else if (askedIn(ask).length > 0) draft.refuse({ kind: 'with-the-person', ask: id })
    else draft.put({ ...ask, standing: { kind: 'met', evidence } })
  }
  return draft.ended({}, book.items)
}

export type Hand = Readonly<{ ask: AskId; wait: Wait | null }>
/** Puts asks in the hands of the person, of a time or of an event; `null` takes one back. */
export function hand(book: Book, hands: readonly Hand[]): Wrote {
  const draft = draftOf(book)
  const stops: string[] = []
  for (const { ask: id, wait } of hands) {
    const ask = draft.standing(id)
    if (ask === null) continue
    const asked = askedIn(ask)
    if (ask.holds === true && wait !== null && wait.for !== 'person')
      draft.refuse({ kind: 'holds', ask: id })
    else if (wait === null && ask.standing.kind !== 'waits')
      draft.refuse({ kind: 'not-waiting', ask: id })
    else if (wait === null) {
      stops.push(...asked)
      draft.put(back(ask, null))
    } else if (asked.some(call => wait.for !== 'person' || wait.call !== call))
      draft.refuse({ kind: 'with-the-person', ask: id })
    else draft.put({ ...ask, standing: { kind: 'waits', wait, met: metBefore(ask.standing) } })
  }
  return draft.ended({ stops: [...book.head.stops, ...stops] }, book.items)
}

function metBefore(standing: Standing): Evidence | null {
  if (standing.kind === 'met') return standing.evidence
  return standing.kind === 'waits' ? standing.met : null
}

/** An ask that waits no more: as met as it was before, unless something came back with it. */
function back(ask: Ask, why: string | null): Ask {
  const met = metBefore(ask.standing)
  if (met !== null && why === null) return { ...ask, standing: { kind: 'met', evidence: met } }
  const said = why === null ? null : ({ by: 'person', why } as const)
  return { ...ask, standing: { kind: 'open', back: said } }
}

export type Reply = Readonly<{ kind: 'let' | 'kept' }> | Readonly<{ kind: 'said'; what: string }>
export type Replied = Readonly<{ ask: AskId; reply: Reply }>

/** The answers to the questions of one call. An ask that does not wait on that call any more is left alone: an answer counts once. */
export function answer(book: Book, call: string, replies: readonly Replied[], at: string): Wrote {
  const draft = draftOf(book)
  for (const { ask: id, reply } of replies) {
    const ask = draft.asks.get(id)
    if (ask !== undefined && askedIn(ask).includes(call)) draft.put(replied(ask, reply, at))
  }
  return draft.ended({ stops: book.head.stops.filter(each => each !== call) }, book.items)
}

function replied(ask: Ask, reply: Reply, at: string): Ask {
  if (reply.kind === 'said') return back(ask, reply.what)
  const { standing } = ask
  const wait = standing.kind === 'waits' ? standing.wait : null
  const lets = wait?.for === 'person' ? wait.lets : null
  if (reply.kind === 'kept' || lets === null) return back(ask, null)
  return lets.kind === 'drop'
    ? { ...ask, standing: { kind: 'dropped' } }
    : reworded(ask, lets.says, at)
}

export function elapse(book: Book, now: string): Written {
  const draft = draftOf(book)
  for (const ask of book.asks) {
    const { standing } = ask
    if (standing.kind !== 'waits' || standing.wait.for !== 'time') continue
    const { until } = standing.wait
    if (Date.parse(until) > Date.parse(now)) continue
    const back = { by: 'time', why: `the time it waited for came: ${until}` } as const
    draft.put({ ...ask, standing: { kind: 'open', back } })
  }
  return { book: { ...book, asks: [...draft.asks.values()] }, touched: draft.touched() }
}

export const askingCalls = ({ asks }: Pick<Book, 'asks'>): readonly string[] =>
  asks.flatMap(askedIn)

/** Every ask whose question was closed without an answer is with the agent again: nobody can answer it any more. */
export function forsake(book: Book, ended: readonly string[]): Book {
  const back = { by: 'person', why: CLOSED_UNANSWERED } as const
  return {
    ...book,
    asks: book.asks.map(ask =>
      askedIn(ask).some(call => ended.includes(call))
        ? { ...ask, standing: { kind: 'open', back } }
        : ask,
    ),
  }
}
