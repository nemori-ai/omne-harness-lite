import {
  placeKey,
  type Exchange,
  type ImOutcome,
  type Person,
  type Place,
  type Target,
} from '@omne-harness/im-contract'
import type { Used, UsedAccounts } from './accounts.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { Deps } from './deps.ts'

export type Named = Readonly<{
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

/** The one talk a conversation answers in the name of the person, however it stands. */
export async function answeredIn(
  store: Pick<Deps['store'], 'answeredBy'>,
  tenant: string,
  session: string,
): Promise<ImOutcome<Exchange>> {
  const read = await store.answeredBy(tenant, session)
  if (read.kind !== 'read') return UNAVAILABLE
  const mine = read.value.find(({ home }) => home?.kind === 'reply')
  return mine === undefined ? refused({ kind: 'answers-nobody' }) : done(mine)
}

type Going = Readonly<{ used: Used; exchange: Exchange }>
type Starting = Readonly<{
  used: Used
  named: Named
  before: Exchange | null
  introduced: boolean
}>

/** With whom, on which account, and what there was before: asked anew for a card and for the message it is of. */
export function createFinding(store: Deps['store'], accounts: UsedAccounts) {
  /** What somebody is told first: to whom, on which account, and what there was with them before. */
  async function starting(tenant: string, target: Target): Promise<ImOutcome<Starting>> {
    const used = await accounts.of(tenant, null)
    if (used.kind !== 'done') return used
    if (!used.value.provider.about.startsTalks) return refused({ kind: 'starts-no-talks' })
    const named = await namedBy(used.value, target)
    if (named.kind !== 'done') return named
    const before = await store.byKey(tenant, named.value.lookup)
    if (before.kind !== 'read') return UNAVAILABLE
    const introduced = 'person' in target && before.value?.introduced === true
    return done({ used: used.value, named: named.value, before: before.value, introduced })
  }

  /** What goes on, and on which account. */
  async function going(tenant: string, id: string): Promise<ImOutcome<Going>> {
    const found = await exchangeIn(store, tenant, id)
    if (found.kind !== 'done') return found
    const used = await accounts.of(tenant, found.value.account)
    return used.kind === 'done' ? done({ used: used.value, exchange: found.value }) : used
  }

  return { starting, going }
}
