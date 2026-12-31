import {
  placeKey,
  stepOf,
  wholeText,
  type Exchange,
  type ImExchanges,
  type ImOutcome,
  type Person,
  type Place,
  type Preview,
  type Said,
  type SentTo,
  type Target,
} from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import { requestOf } from './giving.ts'
import type { Draft, ImSending, Placing } from './sending.ts'
import { opened } from './taking-down.ts'

type Named = Readonly<{
  place: Place
  from: Pick<Person, 'id' | 'name' | 'outside'>
  key: string
  /** What the last talk with them is found by. Each question to a group is a thread of its own. */
  lookup: string
}>
/** Whom an id means, as the platform says it now. */
async function namedBy({ use, provider, access }: Used, target: Target): Promise<ImOutcome<Named>> {
  const id = 'person' in target ? target.person : target.group
  const read = await provider
    .people({ ...access, find: { id } })
    .catch(() => ({ kind: 'unavailable', reason: 'failed' }) as const)
  if (read.kind !== 'read') return refused({ kind: 'platform', reason: read.reason })
  if ('person' in target) {
    const from = read.people.find(each => each.id === id)
    if (from === undefined) return refused({ kind: 'no-such-target', id })
    const place = { id: '', name: from.name, kind: 'private' } as const
    const key = placeKey(use.account, place, id)
    return done({ place, from, key, lookup: key })
  }
  const group = read.groups.find(each => each.id === id)
  if (group === undefined) return refused({ kind: 'no-such-target', id })
  const { outside, ...place } = group
  const key = placeKey(use.account, place, '')
  return done({ place, from: { id: '', name: '', outside }, key, lookup: `${key}/asked` })
}

export async function exchangeIn(
  store: Pick<Deps['store'], 'exchange'>,
  tenant: string,
  id: string,
): Promise<ImOutcome<Exchange>> {
  const read = await store.exchange(tenant, id)
  if (read.kind !== 'read') return UNAVAILABLE
  return read.value === null
    ? refused({ kind: 'no-such-exchange', exchange: id })
    : done(read.value)
}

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

/** What the assistant says on an IM: a first word to somebody, and the next one in what goes on. */
export function createSpeaking(
  { store, clock, talks }: Pick<Deps, 'store' | 'clock' | 'talks'>,
  accounts: UsedAccounts,
  sending: ImSending,
): Pick<ImExchanges, 'send' | 'follow' | 'preview'> {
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
    const { batch, id } = exchange
    if (batch === null) return false
    const requests = (['message', 'notice'] as const).map(about =>
      requestOf(id, batch.from, batch.to, about),
    )
    const read = await talks.unread(tenant, session, requests).catch(() => UNAVAILABLE)
    return read.kind === 'read' ? read.value : null
  }

  async function follow(
    tenant: string,
    said: Said & Readonly<{ exchange: string }>,
  ): Promise<ImOutcome<SentTo>> {
    const found = await exchangeIn(store, tenant, said.exchange)
    if (found.kind !== 'done') return found
    const used = await accounts.of(tenant, found.value.account)
    if (used.kind !== 'done') return used
    const { use, provider } = used.value
    const written = wholeText(said.text, {
      person: use.person,
      about: provider.about,
      introduced: found.value.introduced,
    })
    if (written.length > provider.about.maxChars)
      return refused({ kind: 'too-long', max: provider.about.maxChars })
    const draft: Draft = { id: said.id, session: said.session, text: written }
    return sending.sends(tenant, draft, used.value, async () => {
      const now = await exchangeIn(store, tenant, said.exchange)
      if (now.kind !== 'done') return now
      const unseen = await unseenIn(tenant, said.session, now.value)
      if (unseen === null) return UNAVAILABLE
      const { with: other, topic, place } = now.value
      const to = { person: other?.id ?? null, topic, place: place.id === '' ? null : place }
      return { exchange: now.value, to, more: {}, unseen }
    })
  }

  async function send(
    tenant: string,
    said: Said & Readonly<{ target: Target }>,
  ): Promise<ImOutcome<SentTo>> {
    const used = await accounts.of(tenant, null)
    if (used.kind !== 'done') return used
    const { use, provider } = used.value
    if (!provider.about.startsTalks) return refused({ kind: 'starts-no-talks' })
    const named = await namedBy(used.value, said.target)
    if (named.kind !== 'done') return named
    const before = await store.byKey(tenant, named.value.lookup)
    if (before.kind !== 'read') return UNAVAILABLE
    const introduced = 'person' in said.target && before.value?.introduced === true
    const text = wholeText(said.text, { person: use.person, about: provider.about, introduced })
    if (text.length > provider.about.maxChars)
      return refused({ kind: 'too-long', max: provider.about.maxChars })
    const draft: Draft = { id: said.id, session: said.session, text }
    return sending.sends(tenant, draft, used.value, () =>
      begun(tenant, use.account, named.value, said),
    )
  }

  async function preview(
    tenant: string,
    said: Readonly<{ text: string }> &
      (Readonly<{ target: Target }> | Readonly<{ exchange: string }>),
  ): Promise<ImOutcome<Preview>> {
    const isStart = 'target' in said
    const found = isStart ? null : await store.exchange(tenant, said.exchange)
    if (found !== null && (found.kind !== 'read' || found.value === null)) return UNAVAILABLE
    const used = await accounts.of(tenant, found?.value?.account ?? null)
    if (used.kind !== 'done') return used
    const { use, provider } = used.value
    const named = isStart ? await namedBy(used.value, said.target) : null
    if (named !== null && named.kind !== 'done') return named
    const target = named?.value
    const before = target === undefined ? found : await store.byKey(tenant, target.lookup)
    if (before?.kind !== 'read') return UNAVAILABLE
    const exchange = before.value
    const isAgain = isStart && 'group' in said.target ? false : exchange?.introduced === true
    const text = wholeText(said.text, {
      person: use.person,
      about: provider.about,
      introduced: isAgain,
    })
    const place = target?.place ?? exchange?.place
    const to = target?.place.name ?? exchange?.with?.name ?? place?.name ?? ''
    return done({
      account: use.account,
      exchange,
      to: place?.kind === 'group' ? `#${to.replace(/^#/u, '')}` : to,
      outside: target?.from.outside === true || exchange?.outsiders === true,
      answers: isStart || exchange === null ? null : await saidLast(used.value, exchange),
      text,
    })
  }

  return { send, follow, preview }
}
