import {
  deriveSubscriptions,
  feedKey,
  reach,
  reachedFrom,
  recipientKey,
  selectedDrb,
  standingOf,
  subscriptionsOf,
  wantedKey,
  DRB_KIND,
  type Asker,
  type DrbId,
  type Feed,
  type Followed,
  type Intent,
  type PortAnswer,
  type Recipient,
  type Subscriptions,
  type Tenant,
  type TenantId,
  type Wanted,
  type Written,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import type { DrbStore } from '../store.ts'
import { graphOf, keptRecipient, lineOf, liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { serially } from './reach.ts'

export type Left = Readonly<{ writes: number; removals: number }>
const UNREAD = (what: string): PortAnswer => ({ kind: 'unavailable', reason: what })
const EVERY = Number.MAX_SAFE_INTEGER
const STANDS = new Set<Written['state']>(['written', 'theirs', 'refused'])

/** How the changes of the members awake DRBs reach from `from` are subscribed to, as their kinds answer this asker now. A kind that does not answer leaves what was kept. */
export async function feedsFrom(asking: Asking, tenant: Tenant, from: DrbId): Promise<Feed[]> {
  const feeds: Feed[] = []
  const seen = new Set<DrbId>()
  const visit = async (id: DrbId): Promise<void> => {
    if (seen.has(id) || standingOf(tenant.get(id)) !== 'awake') return
    seen.add(id)
    for (const member of tenant.get(id)!.definition.members) {
      if (member.ref.kind === DRB_KIND) await visit(member.ref.identity as DrbId)
      else {
        const answer = await asking.changesTold(member.ref)
        if (answer === null) continue
        const entries = subscriptionsOf(answer)
        const feed =
          answer.state === 'observable' && entries !== null
            ? { source: answer.source, entries }
            : null
        feeds.push({ within: id, member: member.id, feed })
      }
    }
  }
  await visit(from)
  return feeds
}

/** The subscription to a DRB that closed is Notification's to end: closing the source tells each subscriber once and clears it. DRB only forgets that it wrote it. */
function closedSource(graph: Tenant, row: Written): boolean {
  if (row.target.kind !== 'drb') return false
  const standing = standingOf(graph.get(row.target.drb))
  return standing !== 'awake' && standing !== 'sleeping'
}

type Passing = Readonly<{ store: DrbStore; subscriptions: Subscriptions; tenant: TenantId }>
const unanswered = () => ({ kind: 'unknown' }) as const

const stands = (row: Written | undefined, wanted: Wanted): boolean =>
  row !== undefined &&
  STANDS.has(row.state) &&
  (row.level === wanted.level || row.state !== 'written')

/** Writes what should stand and does not yet: the row is kept as being written before Notification is asked, so an answer that is lost is asked for again. Answers how many are left. */
async function writeMissing(
  { store, subscriptions, tenant }: Passing,
  desired: ReadonlyMap<string, Wanted>,
  rows: ReadonlyMap<string, Written>,
): Promise<number> {
  const put = async (row: Written) =>
    (await store.subscription(tenant, { kind: 'row', row })).kind === 'committed'
  const claim = async (wanted: Wanted): Promise<'theirs' | 'writing' | null> => {
    const has = await subscriptions.has(tenant, wanted.recipient, wanted.target)
    if (has.kind !== 'read') return null
    const state = has.value ? 'theirs' : 'writing'
    return (await put({ ...wanted, state })) ? state : null
  }
  const ask = async (wanted: Wanted, previous: Written | undefined): Promise<boolean> => {
    const answer = await subscriptions.write(tenant, wanted).catch(unanswered)
    if (answer.kind === 'done') return put({ ...wanted, state: 'written' })
    if (answer.kind !== 'refused') return false
    if (previous?.state === 'written') return true
    await put({ ...wanted, state: 'refused', reason: answer.reason })
    return true
  }
  let left = 0
  for (const [key, wanted] of desired) {
    const row = rows.get(key)
    if (stands(row, wanted)) continue
    const claimed = row === undefined ? await claim(wanted) : 'writing'
    if (claimed === 'theirs') continue
    if (claimed === null || !(await ask(wanted, row))) left += 1
  }
  return left
}

async function removeStale(
  { store, subscriptions, tenant }: Passing,
  graph: Tenant,
  stale: readonly (readonly [string, Written])[],
): Promise<number> {
  let left = 0
  for (const [key, row] of stale) {
    if ((row.state === 'writing' || row.state === 'written') && !closedSource(graph, row)) {
      const answer = await subscriptions.remove(tenant, row.recipient, row.target).catch(unanswered)
      if (answer.kind !== 'done' && answer.kind !== 'refused') {
        left += 1
        continue
      }
    }
    if ((await store.subscription(tenant, { kind: 'unrow', key })).kind !== 'committed') left += 1
  }
  return left
}

const nameOf = (target: Wanted['target']): string =>
  target.kind === 'drb' ? target.drb : `${target.source} ${target.entry.type}`
const whyNot = (row: Written | undefined): string =>
  row?.state === 'refused' ? (row.reason ?? 'refused') : 'not written yet'

async function followedOf(
  store: DrbStore,
  tenant: TenantId,
  wanted: readonly Wanted[],
): Promise<Followed> {
  const read = await store.following(tenant)
  const written = read.kind === 'read' ? read.value.written : []
  const rows = new Map(written.map(row => [wantedKey(row), row]))
  const waiting: string[] = []
  let following = 0
  for (const { recipient, target } of wanted) {
    const row = rows.get(wantedKey({ recipient, target }))
    if (row?.state === 'written' || row?.state === 'theirs') following += 1
    else waiting.push(`${recipientKey(recipient)} ${nameOf(target)}: ${whyNot(row)}`)
  }
  return { following, waiting }
}

export function createSubscriptionSettling(deps: DrbDependencies) {
  const { store } = deps
  const adopted = new Set<TenantId>()

  /** Takes over the whole-DRB subscriptions that stood before intents were recorded, once for a tenant in a process. */
  async function adopt(subscriptions: Subscriptions, tenant: TenantId): Promise<boolean> {
    if (adopted.has(tenant)) return true
    const at = deps.clock.now()
    const named = await store.list(tenant, { state: 'open', text: '', limit: EVERY })
    if (named.kind !== 'read') return false
    const intents: Intent[] = []
    for (const drb of named.value.drbs) {
      const standing = await subscriptions.standing(tenant, drb.id)
      if (standing.kind !== 'read') return true
      for (const { consumer, origin } of standing.value) {
        const kept = await keptRecipient(deps, tenant, { kind: 'session', consumer })
        if (kept.kind !== 'read') return true
        intents.push({
          drb: drb.id,
          recipient: kept.value,
          member: null,
          level: 'weak',
          origin,
          at,
        })
      }
    }
    if (intents.length > 0) {
      const answer = await store.subscription(tenant, { kind: 'adopt', intents })
      if (answer.kind !== 'committed') return true
    }
    adopted.add(tenant)
    return true
  }

  async function selecting(tenant: TenantId, recipients: readonly Recipient[]) {
    const { consumers } = deps.ports()
    const selecting = new Map<string, DrbId | null | undefined>()
    for (const recipient of recipients) {
      if (recipient.kind !== 'session' || selecting.has(recipient.consumer)) continue
      const at = await lineOf(deps, tenant, recipient.consumer)
      const selected =
        at.kind === 'read' ? await consumers?.selected(tenant, at.value.head) : undefined
      const drb = selected?.kind === 'read' ? selectedDrb(selected.value) : undefined
      selecting.set(recipient.consumer, drb)
    }
    return selecting
  }

  async function pass(tenant: TenantId): Promise<Left | null> {
    const { subscriptions } = deps.ports()
    if (subscriptions === undefined || !(await adopt(subscriptions, tenant))) return null
    const read = await store.following(tenant)
    if (read.kind !== 'read') return null
    const { intents, feeds, written } = read.value
    if (intents.length === 0 && written.length === 0) return { writes: 0, removals: 0 }
    const selected = await selecting(
      tenant,
      [...intents, ...written].map(each => each.recipient),
    )
    const about = await graphOf(deps, tenant, [
      ...intents.map(({ drb }) => drb),
      ...written.flatMap(({ target }) => (target.kind === 'drb' ? [target.drb] : [])),
      ...[...selected.values()].flatMap(drb => drb ?? []),
    ])
    if (about.kind !== 'read') return null
    const graph = about.value
    const kept = new Map(feeds.map(each => [feedKey(each.within, each.member), each.feed]))
    const deriving = {
      tenant: graph,
      feedOf: (w: DrbId, m: Feed['member']) => kept.get(feedKey(w, m)),
    }
    const reached = new Map(
      [...selected].map(([consumer, drb]) => [
        consumer,
        new Set(reach(graph, drb == null ? null : { kind: DRB_KIND, identity: drb })),
      ]),
    )
    const known = (recipient: Recipient) =>
      recipient.kind === 'person' || selected.get(recipient.consumer) !== undefined
    const desired = new Map(
      deriveSubscriptions({
        ...deriving,
        intents: intents.filter(intent => known(intent.recipient)),
        reaches: (recipient, drb) =>
          recipient.kind === 'person' || reached.get(recipient.consumer)!.has(drb),
      }).map(each => [wantedKey(each), each]),
    )
    const backed = new Set(
      deriveSubscriptions({ ...deriving, intents, reaches: () => true }).map(wantedKey),
    )
    const rows = new Map(written.map(row => [wantedKey(row), row]))
    const at = { store, subscriptions, tenant }
    const writes = await writeMissing(at, desired, rows)
    const waits = (key: string, row: Written) => backed.has(key) && !known(row.recipient)
    const stale = [...rows].filter(([key]) => !desired.has(key))
    const waiting = stale.filter(([key, row]) => waits(key, row)).length
    const removals = await removeStale(
      at,
      graph,
      stale.filter(([key, row]) => !waits(key, row)),
    )
    return { writes: writes + waiting, removals }
  }

  const settle = (tenant: TenantId): Promise<Left | null> =>
    serially(deps, `subscriptions\n${tenant}`, () => pass(tenant))

  return {
    settle,

    /** After a DRB woke or changed its members: keeps how its members, and those of the DRBs that reach it, are subscribed to, when the tenant follows anything. */
    async refresh(asker: Asker, around: DrbId): Promise<void> {
      const following = await store.following(asker.tenant)
      if (following.kind !== 'read' || following.value.intents.length === 0) return
      const live = await liveOf(deps, asker, [around])
      if (live.kind !== 'done') return
      const { tenant, asking } = live.value
      const feeds: Feed[] = []
      for (const id of reachedFrom(tenant, around))
        feeds.push(...(await feedsFrom(asking, tenant, id)))
      await store.subscription(asker.tenant, { kind: 'feeds', feeds, at: deps.clock.now() })
    },

    followed: (tenant: TenantId, wanted: readonly Wanted[]) => followedOf(store, tenant, wanted),

    async owed(
      tenant: TenantId,
      kind: 'subscriptions' | 'unsubscribe-members',
    ): Promise<PortAnswer> {
      if (deps.ports().subscriptions === undefined) return UNREAD(NO_PORT('subscriptions'))
      const left = await settle(tenant)
      if (left === null) return UNREAD('the subscriptions DRB keeps cannot be read now')
      const open = kind === 'subscriptions' ? left.writes + left.removals : left.removals
      return open === 0
        ? { kind: 'done' }
        : UNREAD(`Notification has not answered ${String(open)} of them yet`)
    },
  }
}
export type SubscriptionSettling = ReturnType<typeof createSubscriptionSettling>

const settlings = new WeakMap<DrbDependencies, SubscriptionSettling>()
/** The one settling of these dependencies: its passes run one at a time for a tenant. */
export function settlingOf(deps: DrbDependencies): SubscriptionSettling {
  const held = settlings.get(deps) ?? createSubscriptionSettling(deps)
  settlings.set(deps, held)
  return held
}
