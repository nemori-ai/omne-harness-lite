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
  | Readonly<{ kind: 'dropped' | 'with-the-person' | 'not-asked' | 'not-waiting'; ask: AskId }>
  | Readonly<{ kind: 'nothing-said' }>
  | Readonly<{ kind: 'calls-before' | 'calls-unknown'; ask: AskId; calls: readonly string[] }>

export type Written = Readonly<{ book: Book; touched: readonly AskId[] }>
export type Wrote = Readonly<{ ok: Written }> | Readonly<{ refused: Refusal }>

export type Change = Readonly<{ ask: AskId; says: string; looser?: true | undefined }>
/** What words or changes became. `looser`: asks for less than before. */
export type Recording = Readonly<{
  words: 'new' | readonly ItemId[]
  asks?: readonly Readonly<{ says: string }>[] | undefined
  changes?: readonly Change[] | undefined
  drops?: readonly AskId[] | undefined
  reopens?: readonly Readonly<{ ask: AskId; why: string }>[] | undefined
  answers?: readonly AskId[] | undefined
  mended?: string | undefined
  aside?: string | undefined
  next?: readonly Readonly<{ ask: AskId; says: string }>[] | undefined
}>
export type Proof = Readonly<{ ask: AskId; evidence: Evidence }>

const OPEN: Standing = { kind: 'open', back: null }

/** The asks as one write goes over them: found by id, replaced one at a time. */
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
    refuse,
    put(ask: Ask): void {
      const id = askIdOf(ask.no)
      asks.set(id, ask)
      touched.add(id)
    },
    /** An ask that still stands, or null once the write is refused. */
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

/** The question an ask is waiting for the person on, taken back: its call is to be stopped. */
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

function meant(book: Book, words: Recording['words']): readonly Item[] | Refusal {
  const open = book.items.filter(item => item.became === null)
  if (words === 'new') return open
  const byId = new Map(book.items.map(item => [itemIdOf(item), item]))
  const missing = words.find(id => !byId.has(id))
  return missing === undefined
    ? words.flatMap(id => byId.get(id) ?? [])
    : { kind: 'no-such-item', item: missing, have: open.map(itemIdOf) }
}

const saysNothing = ({ words: _words, next: _next, ...said }: Recording): boolean =>
  Object.values(said).every(part => part === undefined || part.length === 0)

/** A tightening stands at once; what loosens or drops an ask stays as it was until the person lets it. */
function apply(draft: Draft, given: Recording, at: string): readonly string[] {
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
    if (looser !== true) edit(ask, before => reworded(before, says, at))
  for (const { ask, why } of given.reopens ?? [])
    edit(ask, before => ({
      ...before,
      since: at,
      standing: { kind: 'open', back: { by: 'person', why } },
    }))
  return stops
}

function answeredInWords(ask: Ask): Ask {
  const back = { by: 'person', why: 'the person answered in the conversation' } as const
  return { ...ask, standing: { kind: 'open', back } }
}

/** Says what words and changes became. Everything of one record stands together or not at all. `at`: the place in the history it is made from. */
export function record(book: Book, given: Recording, at: string): Wrote {
  const items = meant(book, given.words)
  if ('kind' in items) return { refused: items as Refusal }
  if (saysNothing(given) && (given.next === undefined || items.length > 0))
    return { refused: { kind: 'nothing-said' } }
  const draft = draftOf(book)
  const stops = apply(draft, given, at)
  const added = (given.asks ?? []).map(({ says }, index): Ask => {
    const no = book.head.asks + index + 1
    return { no, says, was: null, revision: 1, since: at, next: null, standing: OPEN }
  })
  for (const ask of added) draft.put(ask)
  const lets = letsOf(given).map(({ ask }) => draft.standing(ask))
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
    ...(given.reopens ?? []).map(({ ask }) => ask),
    ...(given.answers ?? []),
  ]
  return [[...new Set(ids)].join(' '), given.mended ?? '', given.aside ?? '']
    .filter(part => part !== '')
    .join('; ')
}

/** What of a record waits for the person to let it happen. */
export const letsOf = (
  given: Pick<Recording, 'changes' | 'drops'>,
): readonly Readonly<{ ask: AskId; lets: Let }>[] => [
  ...(given.changes ?? []).flatMap(({ ask, says, looser }) =>
    looser === true ? [{ ask, lets: { kind: 'looser', says } as const }] : [],
  ),
  ...(given.drops ?? []).map(ask => ({ ask, lets: { kind: 'drop' } as const })),
]

/** Takes evidence that asks are met. An ask the person is asked about is not the agent's to call met. */
export function meet(book: Book, proofs: readonly Proof[]): Wrote {
  const draft = draftOf(book)
  for (const { ask: id, evidence } of proofs) {
    const ask = draft.standing(id)
    if (ask === null) continue
    if (askedIn(ask).length > 0) draft.refuse({ kind: 'with-the-person', ask: id })
    else draft.put({ ...ask, standing: { kind: 'met', evidence } })
  }
  return draft.ended({}, book.items)
}

/** Puts asks in the hands of the person, of a time or of an event; `null` takes one back. */
export function hand(book: Book, asks: readonly AskId[], wait: Wait | null): Wrote {
  const draft = draftOf(book)
  const stops: string[] = []
  for (const id of asks) {
    const ask = draft.standing(id)
    if (ask === null) continue
    const { standing } = ask
    if (wait === null) {
      if (standing.kind !== 'waits') draft.refuse({ kind: 'not-waiting', ask: id })
      else {
        stops.push(...askedIn(ask))
        draft.put(back(ask, null))
      }
    } else if (askedIn(ask).some(call => wait.for !== 'person' || wait.call !== call))
      draft.refuse({ kind: 'with-the-person', ask: id })
    else draft.put({ ...ask, standing: { kind: 'waits', wait, met: metBefore(standing) } })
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

/** The answer to the question of one call. An ask that does not wait on that call any more is left alone: an answer counts once. */
export function answer(book: Book, call: string, reply: Reply, at: string): Wrote {
  const draft = draftOf(book)
  for (const ask of book.asks) {
    if (!askedIn(ask).includes(call)) continue
    const { standing } = ask
    const lets =
      standing.kind === 'waits' && standing.wait.for === 'person' ? standing.wait.lets : null
    if (reply.kind === 'said') draft.put(back(ask, reply.what))
    else if (reply.kind === 'kept' || lets === null) draft.put(back(ask, null))
    else if (lets.kind === 'drop') draft.put({ ...ask, standing: { kind: 'dropped' } })
    else draft.put(reworded(ask, lets.says, at))
  }
  const stops = book.head.stops.filter(each => each !== call)
  return draft.ended({ stops }, book.items)
}
