import {
  draftsOnly,
  stepOf,
  wholeText,
  type Exchange,
  type ImExchanges,
  type ImOutcome,
  type Place,
  type Preview,
  type Said,
  type SentTo,
  type Target,
} from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import { batchRequests } from './drafts.ts'
import { briefReader } from './briefs.ts'
import type { Hearing } from './hearing.ts'
import { createFinding, exchangeIn, type Named } from './finding.ts'
import type { Draft, ImSending, Placing } from './sending.ts'
import { opened } from './taking-down.ts'

const LAST = 10
/** What a colleague said last, for the person to see what is being answered. */
async function saidLast({ provider, access }: Used, exchange: Exchange): Promise<string | null> {
  const { place, topic } = exchange
  if (provider.history === undefined || place.id === '') return null
  const read = await provider
    .history({ ...access, place, topic, before: null, limit: LAST })
    .catch(() => null)
  if (read?.kind !== 'read') return null
  return read.messages.findLast(({ from }) => from.kind !== 'bot')?.text ?? null
}

const shownAs = ({ kind }: Place, name: string): string =>
  kind === 'group' ? `#${name.replace(/^#/u, '')}` : name
const whole = ({ use, provider: { about } }: Used, text: string, introduced: boolean): string =>
  wholeText(text, { person: use.person, about, introduced })
function wordsOf(used: Used, said: string, introduced: boolean): ImOutcome<string> {
  const { maxChars: max } = used.provider.about
  const text = whole(used, said, introduced)
  return text.length > max ? refused({ kind: 'too-long', max }) : done(text)
}
/** What the assistant says on an IM: a first word to somebody, and the next one in what goes on. */
export function createSpeaking(
  { store, clock, talks }: Pick<Deps, 'store' | 'clock' | 'talks'>,
  accounts: UsedAccounts,
  sending: ImSending,
  { stops }: Pick<Hearing, 'stops'>,
): Pick<ImExchanges, 'send' | 'follow' | 'answer' | 'preview'> {
  const { starting, going } = createFinding(store, accounts)
  const briefOf = briefReader(store)

  /** The one exchange a conversation answers in the name of the person. */
  async function answeredBy(tenant: string, session: string): Promise<ImOutcome<string>> {
    const read = await store.answeredBy(tenant, session)
    if (read.kind !== 'read') return UNAVAILABLE
    const mine = read.value.find(({ home }) => home?.kind === 'reply')
    return mine === undefined ? refused({ kind: 'answers-nobody' }) : done(mine.id)
  }

  /** Nothing is said in the name of the person where no brief of theirs covers it at that moment. */
  async function covered(tenant: string, exchange: Exchange): Promise<ImOutcome<null>> {
    if (exchange.home?.kind !== 'reply' || exchange.state !== 'talking') return done(null)
    const brief = await briefOf(tenant, exchange)
    if (brief.kind !== 'read') return UNAVAILABLE
    if (brief.value !== null) return done(null)
    await stops(tenant, exchange.id, 'no-brief')
    const stopped = { ...exchange, state: 'stopped', why: 'no-brief' } as const
    return refused({ kind: 'not-clear', why: 'stopped', exchange: stopped })
  }
  /** Where a first word goes: a talk nobody has, or has had to its end. */
  async function begun(
    tenant: string,
    account: string,
    { place, from, key, lookup }: Named,
    { id, session }: Pick<Said, 'id' | 'session'>,
  ): Promise<Placing | ImOutcome<never>> {
    const read = await store.byKey(tenant, lookup)
    if (read.kind !== 'read') return UNAVAILABLE
    const before = read.value
    const isGroup = place.kind === 'group'
    if (before !== null) {
      const step = stepOf(before, { kind: 'start', session })
      if (step.kind !== 'to')
        return refused({
          kind: 'barred',
          why: step.kind === 'barred' ? step.why : 'elsewhere',
          exchange: before,
        })
      if (!isGroup) {
        const to = {
          person: from.id,
          topic: null,
          place: before.place.id === '' ? null : before.place,
        }
        return { exchange: step.next, to, more: {}, unseen: false }
      }
    }
    const named = isGroup ? `${key}/asked/${encodeURIComponent(id)}` : key
    const first = opened(named, account, { place, topic: null, from, at: clock.now() })
    const home = { kind: 'work', session } as const
    const exchange = { ...first, home, outsiders: from.outside }
    return {
      exchange,
      to: { person: isGroup ? null : from.id, topic: null, place: isGroup ? place : null },
      more: { keys: [named, lookup], expects: { key: lookup, exchange: before?.id ?? null } },
      unseen: false,
    }
  }

  /** Whether this session has words of the exchange in front of it that it had not read when it made its call. */
  async function unseenIn(
    tenant: string,
    session: string,
    exchange: Exchange,
  ): Promise<boolean | null> {
    const requests = batchRequests(exchange)
    if (requests.length === 0) return false
    const read = await talks.unread(tenant, session, requests).catch(() => UNAVAILABLE)
    return read.kind === 'read' ? read.value : null
  }

  async function goesOn(
    tenant: string,
    said: Said & Readonly<{ exchange: string }>,
    isShown: boolean,
  ): Promise<ImOutcome<SentTo>> {
    const found = await going(tenant, said.exchange)
    if (found.kind !== 'done') return found
    const { used, exchange } = found.value
    const text = wordsOf(used, said.text, exchange.introduced)
    if (text.kind !== 'done') return text
    const draft: Draft = { id: said.id, session: said.session, text: text.value }
    return sending.sends(tenant, draft, used, async () => {
      const now = await exchangeIn(store, tenant, said.exchange)
      if (now.kind !== 'done') return now
      const may = await covered(tenant, now.value)
      if (may.kind !== 'done') return may
      const why = isShown ? null : draftsOnly(now.value)
      if (why !== null) return refused({ kind: 'drafts-only', why })
      const unseen = await unseenIn(tenant, said.session, now.value)
      if (unseen === null) return UNAVAILABLE
      const { with: other, topic, place } = now.value
      const to = { person: other?.id ?? null, topic, place: place.id === '' ? null : place }
      return { exchange: now.value, to, more: {}, unseen }
    })
  }

  const answer: ImExchanges['answer'] = async (tenant, { isShown, ...said }) => {
    const found = await answeredBy(tenant, said.session)
    return found.kind === 'done'
      ? goesOn(tenant, { ...said, exchange: found.value }, isShown)
      : found
  }

  async function send(
    tenant: string,
    said: Said & Readonly<{ target: Target }>,
  ): Promise<ImOutcome<SentTo>> {
    const opened = await store.opened(tenant, said.session)
    if (opened.kind !== 'read') return UNAVAILABLE
    if (opened.value !== null) return refused({ kind: 'answers-only' })
    const start = await starting(tenant, said.target)
    if (start.kind !== 'done') return start
    const { used, named, introduced } = start.value
    const text = wordsOf(used, said.text, introduced)
    if (text.kind !== 'done') return text
    const draft: Draft = { id: said.id, session: said.session, text: text.value }
    return sending.sends(tenant, draft, used, () => begun(tenant, used.use.account, named, said))
  }

  async function previewOfStart(
    tenant: string,
    { text, target }: Readonly<{ text: string; target: Target }>,
  ): Promise<ImOutcome<Preview>> {
    const start = await starting(tenant, target)
    if (start.kind !== 'done') return start
    const { used, named, before, introduced } = start.value
    return done({
      account: used.use.account,
      exchange: before,
      to: shownAs(named.place, named.place.name),
      outside: named.from.outside || before?.outsiders === true,
      answers: null,
      text: whole(used, text, introduced),
    })
  }

  async function previewOfNext(
    tenant: string,
    { text, exchange: id }: Readonly<{ text: string; exchange: string }>,
  ): Promise<ImOutcome<Preview>> {
    const found = await going(tenant, id)
    if (found.kind !== 'done') return found
    const { used, exchange } = found.value
    return done({
      account: used.use.account,
      exchange,
      to: shownAs(exchange.place, exchange.with?.name ?? exchange.place.name),
      outside: exchange.outsiders,
      answers: await saidLast(used, exchange),
      text: whole(used, text, exchange.introduced),
    })
  }

  return {
    send,
    follow: (tenant, said) => goesOn(tenant, said, true),
    answer,
    async preview(tenant, said) {
      if ('target' in said) return previewOfStart(tenant, said)
      if ('exchange' in said) return previewOfNext(tenant, said)
      const found = await answeredBy(tenant, said.answers)
      if (found.kind !== 'done') return found
      return previewOfNext(tenant, { text: said.text, exchange: found.value })
    },
  }
}
