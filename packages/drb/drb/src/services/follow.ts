import {
  deriveSubscriptions,
  feedKey,
  intentKey,
  memberAt,
  refusal,
  subscriptionsOf,
  DRB_KIND,
  type Asker,
  type DrbId,
  type Feed,
  type Followed,
  type FollowInput,
  type Intent,
  type MemberPath,
  type Outcome,
  type Refusal,
  type Tenant,
} from '@omne-harness/drb-contract'
import type { Asking } from '../asking.ts'
import { done, refused, unavailable, uncommitted } from '../outcome.ts'
import { pathOf } from './address.ts'
import { graphOf, keptRecipient, liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { feedsFrom, settlingOf } from './subscriptions.ts'

export const NO_MEMBER = (reason: string) =>
  refusal('member-not-found', reason, 'show lists the members; name one by its id or its role')

type Named =
  | Readonly<{ path: MemberPath | null; from: DrbId; feed?: readonly Feed[] }>
  | Readonly<{ refusal: Refusal }>
/** The member a path names, with how its changes are subscribed to: one that cannot be subscribed to is refused, saying how it is read instead. */
async function followedMember(
  tenant: Tenant,
  asking: Asking,
  drb: DrbId,
  member: string | null,
): Promise<Named> {
  if (member === null) return { path: null, from: drb }
  const path = pathOf(tenant, drb, member.split('/'))
  const at = typeof path === 'string' ? null : memberAt(tenant, drb, path)
  if (typeof path === 'string' || at === null)
    return { refusal: NO_MEMBER(typeof path === 'string' ? path : `no member "${member}"`) }
  if (at.member.ref.kind === DRB_KIND) return { path, from: at.member.ref.identity as DrbId }
  const answer = await asking.changes(at.member.ref)
  if (answer.state === 'query-only')
    return {
      refusal: refusal(
        'query-only',
        `its changes can only be read: ${answer.how}`,
        'read it again when you need it',
      ),
    }
  const entries = subscriptionsOf(answer)
  if (answer.state !== 'observable' || entries === null)
    return {
      refusal: refusal(
        'unsupported',
        answer.state === 'unsupported'
          ? answer.reason
          : 'its kind does not say how its changes are subscribed to',
        'show says how each member can be followed',
      ),
    }
  const feed = { source: answer.source, entries }
  return { path, from: at.within, feed: [{ within: at.within, member: at.member.id, feed }] }
}

async function standingOfIntent(
  deps: DrbDependencies,
  asker: Asker,
  intent: Intent,
): Promise<Followed> {
  const { store } = deps
  const settling = settlingOf(deps)
  await settling.settle(asker.tenant)
  const live = await graphOf(deps, asker.tenant, [intent.drb])
  const read = await store.following(asker.tenant)
  if (live.kind !== 'read' || read.kind !== 'read') return { following: 0, waiting: ['not read'] }
  const kept = new Map(read.value.feeds.map(each => [feedKey(each.within, each.member), each.feed]))
  const wanted = deriveSubscriptions({
    intents: [intent],
    tenant: live.value,
    reaches: () => true,
    feedOf: (within, member) => kept.get(feedKey(within, member)),
  })
  return settling.followed(asker.tenant, wanted)
}

type Guards = Readonly<{
  inUse(asker: Asker, drb: DrbId): Promise<Outcome<null>>
  reaches(asker: Asker, consumer: string, drb: DrbId): Promise<Outcome<null>>
}>

/** Records that a recipient follows a DRB or one member of it, then says how its subscriptions stand after one pass. */
export async function subscribeTo(
  deps: DrbDependencies,
  { inUse, reaches }: Guards,
  asker: Asker,
  input: FollowInput,
): Promise<Outcome<Followed>> {
  const { store, clock } = deps
  const { recipient, drb } = input
  const admitted = await inUse(asker, drb)
  if (admitted.kind !== 'done') return admitted
  if (recipient.kind === 'session') {
    const reached = await reaches(asker, recipient.consumer, drb)
    if (reached.kind !== 'done') return reached
  }
  const { subscriptions } = deps.ports()
  if (subscriptions === undefined) return unavailable(NO_PORT('subscriptions'))
  const live = await liveOf(deps, asker, [drb])
  if (live.kind !== 'done') return live
  const { tenant, asking } = live.value
  const named = await followedMember(tenant, asking, drb, input.member)
  if ('refusal' in named) return refused(named.refusal)
  const origin = await subscriptions.origin(asker, recipient)
  if (origin.kind !== 'read') return unavailable(origin.reason)
  const kept = await keptRecipient(deps, asker.tenant, recipient)
  if (kept.kind !== 'read') return unavailable(kept.reason)
  const intent: Intent = {
    drb,
    recipient: kept.value,
    member: named.path,
    level: input.level ?? 'weak',
    origin: origin.value,
    at: clock.now(),
  }
  const feeds = named.feed ?? (await feedsFrom(asking, tenant, named.from))
  const answer = await store.subscription(asker.tenant, { kind: 'intend', intent, feeds })
  if (answer.kind !== 'committed') return uncommitted(answer)
  if (answer.value.kind === 'refused') return refused(answer.value.refusal)
  return done(await standingOfIntent(deps, asker, intent))
}

export async function unsubscribeFrom(
  deps: DrbDependencies,
  asker: Asker,
  input: FollowInput,
): Promise<Outcome<Followed>> {
  const { store, clock } = deps
  const live = await liveOf(deps, asker, [input.drb])
  if (live.kind !== 'done') return live
  const path =
    input.member === null ? null : pathOf(live.value.tenant, input.drb, input.member.split('/'))
  if (typeof path === 'string') return refused(NO_MEMBER(path))
  const kept = await keptRecipient(deps, asker.tenant, input.recipient)
  if (kept.kind !== 'read') return unavailable(kept.reason)
  const key = intentKey({ drb: input.drb, recipient: kept.value, member: path })
  const answer = await store.subscription(asker.tenant, {
    kind: 'forget',
    key,
    at: clock.now(),
  })
  if (answer.kind !== 'committed') return uncommitted(answer)
  await settlingOf(deps).settle(asker.tenant)
  return done({ following: 0, waiting: [] })
}
