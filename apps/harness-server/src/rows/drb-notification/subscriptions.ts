import type {
  Asker,
  Consumer,
  Consumers,
  DrbId,
  Json,
  PortAnswer,
  PortRead,
  Recipient,
  Subscriptions,
  Target,
  TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  tenantIdSchema,
  type CallContext,
  type NotificationSubscriptions,
  type RecipientRef,
  type Subscription,
  type SubscriptionKey,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { NamedWork } from '../session-provider/work-port.ts'
import type { CallOrigin } from '../tool-bindings/live-calls.ts'
import { DRB_SOURCE, ORDINARY_TYPES } from './source.ts'

export type SubscriptionReads = Readonly<{
  subscriptions(): NotificationSubscriptions | undefined
  consumers(): Consumers | undefined
  originOf(asker: Asker): CallOrigin | undefined
  work: NamedWork
  lend<T>(tenant: TenantId, origin: CallOrigin, run: () => Promise<T>): Promise<T>
}>

/** Who a subscription DRB writes is written for: a call of a session, or the owner of the tenant. */
type Origin = (CallOrigin & Readonly<{ kind: 'agent' }>) | Readonly<{ kind: 'owner' }>
const OWNER = { kind: 'owner' } as const

const agentOf = (consumer: string) => ({ kind: 'agent', ref: consumer }) as const
const refOf = (recipient: Recipient): RecipientRef =>
  recipient.kind === 'person' ? { kind: 'person' } : agentOf(recipient.consumer)
const NOT_THERE = { kind: 'unavailable', reason: 'Notification is not there' } as const
const NOT_ITS_CALL = {
  kind: 'unavailable',
  reason: 'a session follows from a tool call of its own; ask in that session',
} as const
const NOT_READ = { kind: 'unavailable', reason: 'the session cannot be read now' } as const
const NO_TENANT: PortAnswer = { kind: 'refused', reason: 'the tenant is no tenant of Notification' }

const tenantOf = (tenant: DrbTenantId): TenantId | null => {
  const parsed = tenantIdSchema.safeParse(tenant)
  return parsed.success ? parsed.data : null
}

/** The recipient's own context: Notification lets an agent subscribe only itself, and the owner anyone of the tenant. */
function contextOf(tenant: TenantId, recipient: Recipient, call?: string): CallContext {
  if (recipient.kind === 'person') return { tenant, subject: null, actor: OWNER }
  const actor = { kind: 'agent', recipient: agentOf(recipient.consumer) } as const
  return call === undefined
    ? { tenant, subject: null, actor }
    : { tenant, subject: null, actor, call }
}

function originOf(value: Json): Origin | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { kind, actorRef, session, call } = value as Record<string, Json>
  if (kind === 'owner') return OWNER
  const named = [actorRef, session, call].every(each => typeof each === 'string' && each !== '')
  return kind === 'agent' && named
    ? { kind, actorRef: actorRef as string, session: session as string, call: call as string }
    : null
}

/** The subscriptions of Notification one target is: a DRB is each ordinary event type of `drb.drbs` about it; a member is one event type of its own source. */
export function keysOf(recipient: Recipient, target: Target): SubscriptionKey[] {
  const to = refOf(recipient)
  if (target.kind === 'drb')
    return ORDINARY_TYPES.map(type => ({
      recipient: to,
      source: DRB_SOURCE,
      type,
      scope: { kind: 'subject', equals: target.drb },
    })) as SubscriptionKey[]
  const { type, scope, filter } = target.entry
  const key = { recipient: to, source: target.source, type, scope: scope ?? { kind: 'all' } }
  return [filter === undefined ? key : { ...key, filter }] as SubscriptionKey[]
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, each]) => [key, sorted(each)]),
  )
}
const stands = (listed: readonly Subscription[], key: SubscriptionKey): boolean =>
  listed.some(
    each =>
      each.level !== 'off' &&
      !each.expired &&
      each.source === key.source &&
      each.type === key.type &&
      same(each.scope, key.scope) &&
      same(each.filter ?? {}, key.filter ?? {}),
  )

/** Every answer done is done; otherwise the first that is not, in the order unknown, unavailable, refused. */
function joined(answers: readonly Readonly<{ kind: string; reason?: unknown }>[]): PortAnswer {
  if (answers.some(each => each.kind === 'unknown')) return { kind: 'unknown' }
  if (answers.some(each => each.kind === 'basis-unavailable'))
    return { kind: 'unavailable', reason: 'Notification cannot decide this now' }
  const refused = answers.find(each => each.kind === 'refused')
  return refused === undefined
    ? { kind: 'done' }
    : { kind: 'refused', reason: `Notification answered ${String(refused.reason)}` }
}

const unknownOnThrow = () => ({ kind: 'unknown' }) as const

/** DRB's subscriptions port over Notification: what DRB derives from its intents is written as the recipient's own subscriptions, by who asked to follow. */
export function drbSubscriptions(reads: SubscriptionReads): Subscriptions {
  async function listed(tenant: TenantId, recipient: Recipient) {
    const subscriptions = reads.subscriptions()
    if (subscriptions === undefined) return null
    const answer = await subscriptions
      .list(contextOf(tenant, recipient), refOf(recipient))
      .catch(unknownOnThrow)
    return answer.kind === 'done' ? answer.value : null
  }

  return {
    async origin(asker, recipient): Promise<PortRead<Json>> {
      if (recipient.kind === 'person') return { kind: 'read', value: OWNER }
      const origin = reads.originOf(asker)
      if (origin === undefined) return NOT_ITS_CALL
      const [asking, following] = await Promise.all(
        [origin.session, recipient.consumer].map(each => reads.work.lineOf(asker.tenant, each)),
      )
      if (asking?.kind === 'unavailable' || following?.kind === 'unavailable') return NOT_READ
      const same = asking?.kind === 'line' && following?.kind === 'line'
      if (!same || asking.line !== following.line) return NOT_ITS_CALL
      return { kind: 'read', value: { kind: 'agent', ...origin } }
    },

    async has(tenant, recipient, target) {
      const notified = tenantOf(tenant)
      const found = notified === null ? null : await listed(notified, recipient)
      if (found === null) return NOT_THERE
      return { kind: 'read', value: keysOf(recipient, target).every(key => stands(found, key)) }
    },

    async write(tenant, wanted) {
      const notified = tenantOf(tenant)
      if (notified === null) return NO_TENANT
      const subscriptions = reads.subscriptions()
      if (subscriptions === undefined) return NOT_THERE
      const origin = originOf(wanted.origin)
      if (origin === null) return { kind: 'refused', reason: 'nobody is named as who follows' }
      const { recipient, level } = wanted
      const ctx: CallContext =
        origin.kind === 'owner'
          ? { tenant: notified, subject: null, actor: OWNER }
          : contextOf(notified, recipient, origin.call)
      const setting = async () => {
        const answers = []
        for (const key of keysOf(recipient, wanted.target)) {
          const change = { ...key, level, note: null, term: { kind: 'standing' } } as const
          answers.push(await subscriptions.set(ctx, change).catch(unknownOnThrow))
        }
        return joined(answers)
      }
      return origin.kind === 'owner' ? setting() : reads.lend(notified, origin, setting)
    },

    async remove(tenant, recipient, target) {
      const notified = tenantOf(tenant)
      if (notified === null) return NO_TENANT
      const subscriptions = reads.subscriptions()
      if (subscriptions === undefined) return NOT_THERE
      const answers = []
      for (const key of keysOf(recipient, target))
        answers.push(
          await subscriptions.remove(contextOf(notified, recipient), key).catch(unknownOnThrow),
        )
      return joined(answers)
    },

    async standing(tenant, drb) {
      const following = await subscribers(tenant, drb)
      if (following.kind !== 'read') return following
      const value = following.value.map(({ consumer, written }) => {
        const by = written.find(each => each.creator.kind === 'agent')?.creator
        const origin: Origin =
          by?.kind === 'agent'
            ? {
                kind: 'agent',
                actorRef: by.actorRef,
                session: by.originatingSessionRef,
                call: by.originatingCallRef,
              }
            : OWNER
        return { consumer, origin }
      })
      return { kind: 'read', value }
    },

    async of(tenant, drb): Promise<PortRead<readonly string[]>> {
      const following = await subscribers(tenant, drb)
      return following.kind === 'read'
        ? { kind: 'read', value: following.value.map(each => each.consumer) }
        : following
    },
  }

  /** The line of each work that uses a DRB: only the session that goes on with a work selects for it, the last one there while the next is not created. */
  async function followingLines(
    tenant: DrbTenantId,
    using: readonly Consumer[],
  ): Promise<readonly string[] | null> {
    const all = await Promise.all(using.map(({ ref }) => reads.work.standing(tenant, ref)))
    if (all.some(at => at.kind === 'unavailable')) return null
    return all.flatMap((at, index) => {
      if (at.kind !== 'work' && at.kind !== 'on-the-way') return []
      const selects = at.kind === 'work' ? at.session : at.from
      return selects === using[index]?.ref ? [at.line] : []
    })
  }

  async function subscribers(
    tenant: DrbTenantId,
    drb: DrbId,
  ): Promise<
    PortRead<readonly Readonly<{ consumer: string; written: readonly Subscription[] }>[]>
  > {
    const notified = tenantOf(tenant)
    const consumers = reads.consumers()
    if (notified === null || reads.subscriptions() === undefined || consumers === undefined)
      return { kind: 'unavailable', reason: 'Notification or the sessions are not there' }
    const using = await consumers.using(tenant, [drb])
    if (using.kind !== 'read') return using
    const found = []
    const lines = await followingLines(tenant, using.value)
    if (lines === null) return NOT_READ
    for (const ref of lines) {
      const all = await listed(notified, { kind: 'session', consumer: ref })
      if (all === null) return { kind: 'unavailable', reason: 'Notification did not answer' }
      const written = all.filter(
        each =>
          each.source === DRB_SOURCE &&
          each.scope.kind === 'subject' &&
          each.scope.equals === drb &&
          each.level !== 'off',
      )
      if (written.length > 0) found.push({ consumer: ref, written })
    }
    return { kind: 'read', value: found }
  }
}
