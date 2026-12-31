import {
  placeKey,
  stepOf,
  wholeText,
  type Exchange,
  type ImExchanges,
  type ImOutcome,
  type Preview,
  type Said,
  type SentTo,
  type Target,
} from '@omne-harness/im-contract'
import type { UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'
import { requestOf } from './giving.ts'
import type { Draft, ImSending, Placing } from './sending.ts'
import { opened } from './taking-down.ts'

const targetOf = (account: string, target: Target) => {
  if ('person' in target) {
    const place = { id: '', name: target.person.name, kind: 'private' } as const
    const key = placeKey(account, place, target.person.id)
    return { place, from: target.person, key, lookup: key }
  }
  const place = { ...target.group, kind: 'group' } as const
  const group = placeKey(account, place, '')
  // Each question to a group is a thread of its own; the last one asked is found by this key.
  return { place, from: { id: '', name: '' }, key: group, lookup: `${group}/asked` }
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
    target: Target,
    { id, session }: Pick<Said, 'id' | 'session'>,
  ): Promise<Placing | ImOutcome<never>> {
    const { place, from, key, lookup } = targetOf(account, target)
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
        return { exchange: step.next, to, more: {} }
      }
    }
    const named = isGroup ? `${key}/asked/${encodeURIComponent(id)}` : key
    const first = opened(named, account, { place, topic: null, from, at: clock.now() })
    const exchange = { ...first, home: { kind: 'work', session } } as const
    return {
      exchange,
      to: { person: isGroup ? null : from.id, topic: null, place: isGroup ? place : null },
      more: { keys: [named, lookup], expects: { key: lookup, exchange: before?.id ?? null } },
    }
  }

  /** Whether this session has words of the exchange in front of it that it had not read when it made its call. */
  async function unseenIn(
    tenant: string,
    session: string,
    exchange: Exchange,
  ): Promise<boolean | null> {
    const { batch, given, id } = exchange
    if (batch === 0) return false
    const requests = (['message', 'notice'] as const).map(about =>
      requestOf(id, batch, given, about),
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
    const unseen = await unseenIn(tenant, said.session, found.value)
    if (unseen === null) return UNAVAILABLE
    const draft: Draft = { id: said.id, session: said.session, text: written, unseen }
    return sending.sends(tenant, draft, used.value, async () => {
      const now = await exchangeIn(store, tenant, said.exchange)
      if (now.kind !== 'done') return now
      const { with: other, topic, place } = now.value
      const to = { person: other?.id ?? null, topic, place: place.id === '' ? null : place }
      return { exchange: now.value, to, more: {} }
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
    const { lookup } = targetOf(use.account, said.target)
    const before = await store.byKey(tenant, lookup)
    if (before.kind !== 'read') return UNAVAILABLE
    const introduced = 'person' in said.target && before.value?.introduced === true
    const text = wholeText(said.text, { person: use.person, about: provider.about, introduced })
    if (text.length > provider.about.maxChars)
      return refused({ kind: 'too-long', max: provider.about.maxChars })
    const draft: Draft = { id: said.id, session: said.session, text, unseen: false }
    return sending.sends(tenant, draft, used.value, () =>
      begun(tenant, use.account, said.target, said),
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
    const target = isStart ? targetOf(use.account, said.target) : null
    const before = target === null ? found : await store.byKey(tenant, target.lookup)
    if (before?.kind !== 'read') return UNAVAILABLE
    const exchange = before.value
    const isAgain = isStart && 'group' in said.target ? false : exchange?.introduced === true
    const text = wholeText(said.text, {
      person: use.person,
      about: provider.about,
      introduced: isAgain,
    })
    const place = target?.place ?? exchange?.place
    const to = exchange?.with?.name ?? place?.name ?? ''
    return done({ exchange, to: place?.kind === 'group' ? `#${to.replace(/^#/u, '')}` : to, text })
  }

  return { send, follow, preview }
}
