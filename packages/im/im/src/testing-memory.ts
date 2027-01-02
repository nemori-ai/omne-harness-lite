import type { WriteCommand, WriteResult } from './command.ts'
import type { AccountNote, Opened, Owed, Sending, Word } from './records.ts'
import type { ShownCard } from './shown-card.ts'
import type { ImStore } from './store.ts'
import type { Brief, Exchange, Job } from '@omne-harness/im-contract'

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
  jobs: Map<string, Job>
}
const NOTE: AccountNote = { cursor: null, marks: null, standing: null }
const at = (account: string, id: string): string => JSON.stringify([account, id])
const read = <T>(value: T) => Promise.resolve({ kind: 'read', value } as const)

/** Whether a command stands on what it was decided on. */
function standing(
  { exchanges, keys, marks, sendings, briefs, jobs }: Tenant,
  { exchange, expects, sending, brief, unbriefs, word, job }: WriteCommand,
): 'stale' | 'repeated' | null {
  const judged = brief ?? unbriefs
  const isMoved = [
    exchange && (exchanges.get(exchange.id)?.exchange.version ?? 0) !== exchange.version,
    expects && (keys.get(expects.key) ?? null) !== expects.exchange,
    sending && (sendings.get(sending.id)?.revision ?? 0) !== sending.revision,
    job && (jobs.get(job.id)?.revision ?? 0) !== job.revision,
    judged && (briefs.get(judged.id)?.version ?? 0) !== judged.version,
  ].some(moved => moved === true)
  if (isMoved) return 'stale'
  return word !== undefined && marks.has(at(word.account, word.id)) ? 'repeated' : null
}

function putTalk(
  { exchanges, keys, marks }: Tenant,
  { exchange, keys: also = [], due = null, word, rewords, ours = [], forgets }: WriteCommand,
): void {
  if (exchange !== undefined) {
    const next = { ...exchange, version: exchange.version + 1 }
    exchanges.set(exchange.id, { exchange: next, due })
    for (const key of also) keys.set(key, exchange.id)
  }
  if (word !== undefined)
    marks.set(at(word.account, word.id), {
      ...word,
      word: word.no > 0 ? word : null,
      isOurs: false,
    })
  if (rewords !== undefined)
    marks.set(at(rewords.account, rewords.id), { ...rewords, word: rewords, isOurs: false })
  for (const own of ours) marks.set(at(own.account, own.id), { ...own, word: null, isOurs: true })
  if (forgets === undefined) return
  for (const [key, mark] of marks)
    if (mark.exchange === forgets.exchange && mark.word !== null && mark.word.no <= forgets.upTo)
      marks.set(key, { ...mark, word: null })
}

function putRest(
  { sendings, accounts, cards, briefs, opened: rooms, owes: owed, jobs }: Tenant,
  { sending, account, card, brief, unbriefs, opened, job, owes = [], settled = [] }: WriteCommand,
): void {
  if (sending !== undefined)
    sendings.set(sending.id, { ...sending, revision: sending.revision + 1 })
  if (account !== undefined)
    accounts.set(account.id, { ...NOTE, ...accounts.get(account.id), ...account.note })
  if (card !== undefined) cards.set(card.mark, card)
  if (brief !== undefined) briefs.set(brief.id, { ...brief, version: brief.version + 1 })
  if (unbriefs !== undefined) briefs.delete(unbriefs.id)
  if (opened !== undefined) rooms.set(opened.session, opened)
  if (job !== undefined) jobs.set(job.id, { ...job, revision: job.revision + 1 })
  for (const one of owes) if (!owed.has(one.id)) owed.set(one.id, one)
  for (const id of settled) owed.delete(id)
}

function writeTo(held: Tenant, command: WriteCommand): WriteResult {
  const barred = standing(held, command)
  if (barred !== null) return barred
  putTalk(held, command)
  putRest(held, command)
  return 'written'
}

function owingIn({ exchanges, sendings, owes, jobs }: Tenant, now: string) {
  const rows = [
    ...[...exchanges.values()].map(({ exchange, due }) => ({
      id: exchange.id,
      due,
      of: 'exchange',
    })),
    ...[...sendings.values()].map(({ id, due }) => ({ id, due, of: 'sending' })),
    ...[...jobs.values()].map(({ id, due }) => ({ id, due, of: 'job' })),
  ]
  const due = rows.filter(row => row.due !== null && row.due <= now)
  const next =
    rows.flatMap(row => (row.due !== null && row.due > now ? [row.due] : [])).toSorted()[0] ?? null
  const ids = (of: string) => due.filter(row => row.of === of).map(({ id }) => id)
  return {
    exchanges: ids('exchange'),
    sendings: ids('sending'),
    jobs: ids('job'),
    notices: [...owes.values()],
    next,
  }
}

function forgetsIn({ marks, sendings, cards, jobs }: Tenant, before: string): number {
  const old = [...marks].filter(([, mark]) => mark.word === null && mark.at < before)
  for (const [key] of old) marks.delete(key)
  for (const { id, due, at: since } of sendings.values())
    if (due === null && since < before) sendings.delete(id)
  for (const { mark, state, at: since } of cards.values())
    if (state === 'ended' && since < before) cards.delete(mark)
  for (const { id, state, at: since } of jobs.values())
    if (state === 'over' && since < before) jobs.delete(id)
  return old.length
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
      jobs: new Map(),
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
    job: (name, id) => read(tenant(name).jobs.get(id) ?? null),
    jobs: name =>
      read(
        [...tenant(name).jobs.values()]
          .filter(({ state }) => state !== 'over')
          .toSorted((a, b) => a.id.localeCompare(b.id)),
      ),
    owing: (name, now) => read(owingIn(tenant(name), now)),
    write: (name, command) =>
      Promise.resolve({
        kind: 'committed',
        value: writeTo(tenant(name), structuredClone(command)),
      }),
    forgets: (name, before) =>
      Promise.resolve({ kind: 'committed', value: forgetsIn(tenant(name), before) }),
  }
}
