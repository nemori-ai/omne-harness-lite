import type { WriteCommand, WriteResult } from './command.ts'
import type { AccountNote, Opened, Owed, Sending, Word } from './records.ts'
import type { ShownCard } from './shown-card.ts'
import type { ImStore } from './store.ts'
import type { Brief, Exchange } from '@omne-harness/im-contract'

type Row = Readonly<{ exchange: Exchange; due: string | null }>
type Mark = Readonly<{
  account: string
  exchange: string
  at: string
  word: Word | null
  isOurs: boolean
}>
type Tenant = {
  exchanges: Map<string, Row>
  keys: Map<string, string>
  marks: Map<string, Mark>
  sendings: Map<string, Sending>
  accounts: Map<string, AccountNote>
  owes: Map<string, Owed>
  cards: Map<string, ShownCard>
  briefs: Map<string, Brief>
  opened: Map<string, Opened>
}
const NOTE: AccountNote = { cursor: null, marks: null, standing: null }
const at = (account: string, id: string): string => JSON.stringify([account, id])
const read = <T>(value: T) => Promise.resolve({ kind: 'read', value } as const)

function writeTo(held: Tenant, command: WriteCommand): WriteResult {
  const { exchanges, keys, marks, sendings, accounts, owes } = held
  const { exchange, word, rewords, sending, forgets, account, expects } = command
  const { brief, unbriefs, opened } = command
  const judged = brief ?? unbriefs
  if (
    exchange !== undefined &&
    (exchanges.get(exchange.id)?.exchange.version ?? 0) !== exchange.version
  )
    return 'stale'
  if (expects !== undefined && (keys.get(expects.key) ?? null) !== expects.exchange) return 'stale'
  if (sending !== undefined && (sendings.get(sending.id)?.revision ?? 0) !== sending.revision)
    return 'stale'
  if (judged !== undefined && (held.briefs.get(judged.id)?.version ?? 0) !== judged.version)
    return 'stale'
  if (word !== undefined && marks.has(at(word.account, word.id))) return 'repeated'
  if (exchange !== undefined) {
    exchanges.set(exchange.id, {
      exchange: { ...exchange, version: exchange.version + 1 },
      due: command.due ?? null,
    })
    for (const key of command.keys ?? []) keys.set(key, exchange.id)
  }
  if (word !== undefined)
    marks.set(at(word.account, word.id), {
      ...word,
      word: word.no > 0 ? word : null,
      isOurs: false,
    })
  if (rewords !== undefined)
    marks.set(at(rewords.account, rewords.id), { ...rewords, word: rewords, isOurs: false })
  for (const own of command.ours ?? [])
    marks.set(at(own.account, own.id), { ...own, word: null, isOurs: true })
  if (forgets !== undefined)
    for (const [key, mark] of marks)
      if (mark.exchange === forgets.exchange && mark.word !== null && mark.word.no <= forgets.upTo)
        marks.set(key, { ...mark, word: null })
  if (sending !== undefined)
    sendings.set(sending.id, { ...sending, revision: sending.revision + 1 })
  if (account !== undefined)
    accounts.set(account.id, { ...NOTE, ...accounts.get(account.id), ...account.note })
  if (command.card !== undefined) held.cards.set(command.card.mark, command.card)
  if (brief !== undefined) held.briefs.set(brief.id, { ...brief, version: brief.version + 1 })
  if (unbriefs !== undefined) held.briefs.delete(unbriefs.id)
  if (opened !== undefined) held.opened.set(opened.session, opened)
  for (const one of command.owes ?? []) if (!owes.has(one.id)) owes.set(one.id, one)
  for (const id of command.settled ?? []) owes.delete(id)
  return 'written'
}

/** The register in memory, one write at a time, as the storage keeps it. */
export function createMemoryImStore(): ImStore & Readonly<{ tenant(name: string): Tenant }> {
  const tenants = new Map<string, Tenant>()
  function tenant(name: string): Tenant {
    const held = tenants.get(name)
    if (held !== undefined) return held
    const made: Tenant = {
      exchanges: new Map(),
      keys: new Map(),
      marks: new Map(),
      sendings: new Map(),
      accounts: new Map(),
      owes: new Map(),
      cards: new Map(),
      briefs: new Map(),
      opened: new Map(),
    }
    tenants.set(name, made)
    return made
  }
  const all = (name: string) => [...tenant(name).exchanges.values()].map(({ exchange }) => exchange)
  const byKey = (name: string, key: string): Exchange | null =>
    tenant(name).exchanges.get(tenant(name).keys.get(key) ?? '')?.exchange ?? null
  const going = (exchange: Exchange) => exchange.state !== 'over'
  return {
    tenant,
    heeds(name, { account, id, keys, quotes }) {
      const { marks } = tenant(name)
      const quoted = quotes === null ? null : (marks.get(at(account, quotes))?.exchange ?? null)
      const found = keys.map(key => byKey(name, key)).find(each => each !== null) ?? null
      const exchange =
        quoted === null ? found : (tenant(name).exchanges.get(quoted)?.exchange ?? null)
      return read({ isKnown: marks.has(at(account, id)), exchange, quoted })
    },
    exchange: (name, id) => read(tenant(name).exchanges.get(id)?.exchange ?? null),
    byKey: (name, key) => read(byKey(name, key)),
    words: (name, exchange) =>
      read(
        [...tenant(name).marks.values()]
          .flatMap(mark => (mark.word?.exchange === exchange ? [mark.word] : []))
          .toSorted((a, b) => a.no - b.no),
      ),
    word: (name, account, id) => read(tenant(name).marks.get(at(account, id))?.word ?? null),
    sending: (name, id) => read(tenant(name).sendings.get(id) ?? null),
    account: (name, id) => read(tenant(name).accounts.get(id) ?? NOTE),
    answeredBy: (name, session) => read(all(name).filter(({ home }) => home?.session === session)),
    sessions: (name, home) =>
      read(
        [
          ...new Set(
            all(name)
              .filter(going)
              .flatMap(each =>
                each.home?.kind === home && each.home.session !== null ? [each.home.session] : [],
              ),
          ),
        ].toSorted(),
      ),
    goingOn: (name, account, place) =>
      read(
        all(name)
          .filter(
            each =>
              going(each) &&
              each.account === account &&
              (place === null || each.place.id === place),
          )
          .map(exchange => ({
            exchange,
            sent: [...tenant(name).marks].flatMap(([key, mark]) =>
              mark.isOurs && mark.exchange === exchange.id
                ? [(JSON.parse(key) as string[])[1] ?? '']
                : [],
            ),
            isUnsettled:
              exchange.topic === null &&
              exchange.place.kind === 'group' &&
              [...tenant(name).sendings.values()].some(
                ({ exchange: id, state }) =>
                  id === exchange.id && (state === 'sending' || state === 'unknown'),
              ),
          })),
      ),
    page: (name, before, limit) =>
      read(
        all(name)
          .filter(
            ({ lastAt, id }) =>
              before === null ||
              lastAt < before.lastAt ||
              (lastAt === before.lastAt && id > before.id),
          )
          .toSorted((a, b) => b.lastAt.localeCompare(a.lastAt) || a.id.localeCompare(b.id))
          .slice(0, limit),
      ),
    cards: (name, account, ofThese) =>
      read(
        [...tenant(name).cards.values()]
          .filter(
            each =>
              each.account === account && (each.state !== 'ended' || ofThese.includes(each.card)),
          )
          .toSorted((a, b) => a.at.localeCompare(b.at) || a.mark.localeCompare(b.mark)),
      ),
    card: (name, account, by) =>
      read(
        [...tenant(name).cards.values()].find(
          each =>
            each.account === account &&
            ('mark' in by ? each.mark === by.mark : each.message === by.message),
        ) ?? null,
      ),
    brief: (name, id) => read(tenant(name).briefs.get(id) ?? null),
    briefs: name =>
      read([...tenant(name).briefs.values()].toSorted((a, b) => a.id.localeCompare(b.id))),
    opened: (name, session) => read(tenant(name).opened.get(session) ?? null),
    answering: name =>
      read(
        [...tenant(name).opened.values()]
          .filter(({ state }) => state !== 'gone')
          .map(({ session }) => session)
          .toSorted(),
      ),
    answered: name => read(all(name).filter(each => going(each) && each.home?.kind === 'reply')),
    owing(name, now) {
      const { exchanges, sendings, owes } = tenant(name)
      const rows = [
        ...[...exchanges.values()].map(({ exchange, due }) => ({
          id: exchange.id,
          due,
          of: 'exchange',
        })),
        ...[...sendings.values()].map(({ id, due }) => ({ id, due, of: 'sending' })),
      ]
      const due = rows.filter(row => row.due !== null && row.due <= now)
      const next =
        rows.flatMap(row => (row.due !== null && row.due > now ? [row.due] : [])).toSorted()[0] ??
        null
      const ids = (of: string) => due.filter(row => row.of === of).map(({ id }) => id)
      return read({
        exchanges: ids('exchange'),
        sendings: ids('sending'),
        notices: [...owes.values()],
        next,
      })
    },
    write: (name, command) =>
      Promise.resolve({
        kind: 'committed',
        value: writeTo(tenant(name), structuredClone(command)),
      }),
    forgets(name, before) {
      const { marks } = tenant(name)
      const old = [...marks].filter(([, mark]) => mark.word === null && mark.at < before)
      for (const [key] of old) marks.delete(key)
      const { sendings } = tenant(name)
      for (const { id, due, at: since } of sendings.values())
        if (due === null && since < before) sendings.delete(id)
      const { cards } = tenant(name)
      for (const { mark, state, at: since } of cards.values())
        if (state === 'ended' && since < before) cards.delete(mark)
      return Promise.resolve({ kind: 'committed', value: old.length })
    },
  }
}
