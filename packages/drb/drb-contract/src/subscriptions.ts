import type { Tenant } from './adjust.ts'
import { standingOf } from './lifecycle.ts'
import type { SubscriptionEntry } from './resource-answers.ts'
import { DRB_KIND } from './values.ts'
import type { DrbId, Instant, Json, MemberId, MemberPath } from './values.ts'

export type Recipient =
  | Readonly<{ kind: 'session'; consumer: string }>
  | Readonly<{ kind: 'person' }>
export type Level = 'weak' | 'strong'

/** That a recipient follows a DRB as a whole (`member` null) or one member of it. DRB's fact; `origin` is who wrote it, as the subscriptions port names them. */
export type Intent = Readonly<{
  drb: DrbId
  recipient: Recipient
  member: MemberPath | null
  level: Level
  origin: Json
  at: Instant
}>

/** How the changes of one member are subscribed to, as its kind last answered: null when they cannot be. */
export type Feed = Readonly<{
  within: DrbId
  member: MemberId
  feed: Readonly<{ source: string; entries: readonly SubscriptionEntry[] }> | null
}>

export type Target =
  | Readonly<{ kind: 'drb'; drb: DrbId }>
  | Readonly<{ kind: 'member'; source: string; entry: SubscriptionEntry }>
export type Wanted = Readonly<{ recipient: Recipient; target: Target; level: Level; origin: Json }>
/** One subscription DRB asked Notification to keep. `writing`: asked, the answer not known yet. `theirs`: it stood before DRB asked, so DRB never removes it. */
export type Written = Wanted &
  Readonly<{ state: 'writing' | 'written' | 'theirs' | 'refused'; reason?: string }>
export type Followed = Readonly<{ following: number; waiting: readonly string[] }>
export const pathKey = (member: MemberPath | null): string =>
  member === null ? '' : member.join('/')
export const intentKey = (intent: Pick<Intent, 'drb' | 'recipient' | 'member'>): string =>
  `${intent.drb}\n${recipientKey(intent.recipient)}\n${pathKey(intent.member)}`

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value).filter(([, each]) => each !== undefined)
  return Object.fromEntries(
    entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]),
  )
}
export const recipientKey = (recipient: Recipient): string =>
  recipient.kind === 'person' ? 'person' : `session:${recipient.consumer}`
export const targetKey = (target: Target): string =>
  target.kind === 'drb'
    ? `drb:${target.drb}`
    : `member:${JSON.stringify(sorted([target.source, target.entry.type, target.entry.scope ?? { kind: 'all' }, target.entry.filter ?? {}]))}`
export const wantedKey = (wanted: Pick<Wanted, 'recipient' | 'target'>): string =>
  `${recipientKey(wanted.recipient)}\n${targetKey(wanted.target)}`
export const feedKey = (within: DrbId, member: MemberId): string => `${within}/${member}`

export type Deriving = Readonly<{
  intents: readonly Intent[]
  tenant: Tenant
  /** Whether what the recipient selected reaches the DRB now. */
  reaches(recipient: Recipient, drb: DrbId): boolean
  feedOf(within: DrbId, member: MemberId): Feed['feed'] | undefined
}>

/** The subscriptions DRB keeps written in Notification, as a function of the intents, the member graph, how each DRB stands and what the members answered. A DRB that sleeps keeps only the subscription to itself; one that is released, deleted or out of reach keeps none; one recipient has one subscription to one target, at the strongest level asked. */
export function deriveSubscriptions(input: Deriving): readonly Wanted[] {
  const { tenant, feedOf } = input
  const wanted = new Map<string, Wanted>()
  const want = (intent: Intent, target: Target) => {
    const next = { recipient: intent.recipient, target, level: intent.level, origin: intent.origin }
    const key = wantedKey(next)
    const held = wanted.get(key)
    if (held === undefined || (held.level === 'weak' && next.level === 'strong'))
      wanted.set(key, held === undefined ? next : { ...held, level: 'strong' })
  }
  const members = (intent: Intent, within: DrbId, member: MemberId) => {
    const feed = feedOf(within, member)
    for (const entry of feed?.entries ?? [])
      want(intent, { kind: 'member', source: feed!.source, entry })
  }
  /** The DRB itself, then the members awake DRBs reach from it. What is done with an inner DRB reaches those who follow an outer one as an event about the outer one too, so an inner DRB is not subscribed to again. */
  const whole = (intent: Intent, drb: DrbId) => {
    const standing = standingOf(tenant.get(drb))
    if (standing !== 'awake' && standing !== 'sleeping') return
    want(intent, { kind: 'drb', drb })
    const seen = new Set<DrbId>()
    const inside = (at: DrbId): void => {
      if (seen.has(at) || standingOf(tenant.get(at)) !== 'awake') return
      seen.add(at)
      for (const member of tenant.get(at)!.definition.members)
        if (member.ref.kind === DRB_KIND) inside(member.ref.identity as DrbId)
        else members(intent, at, member.id)
    }
    inside(drb)
  }
  const one = (intent: Intent, path: MemberPath) => {
    let within = intent.drb
    for (const [index, step] of path.entries()) {
      if (standingOf(tenant.get(within)) !== 'awake') return
      const member = tenant.get(within)!.definition.members.find(each => each.id === step)
      if (member === undefined) return
      const inner = member.ref.kind === DRB_KIND ? (member.ref.identity as DrbId) : null
      if (index < path.length - 1) {
        if (inner === null) return
        within = inner
      } else if (inner === null) members(intent, within, member.id)
      else whole(intent, inner)
    }
  }
  for (const intent of input.intents) {
    const standing = standingOf(tenant.get(intent.drb))
    if (standing !== 'awake' && standing !== 'sleeping') continue
    if (!input.reaches(intent.recipient, intent.drb)) continue
    if (intent.member === null) whole(intent, intent.drb)
    else one(intent, intent.member)
  }
  return [...wanted.values()]
}
