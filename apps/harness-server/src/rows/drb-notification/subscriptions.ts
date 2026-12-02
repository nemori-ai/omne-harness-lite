import type {
  Asker,
  Consumers,
  DrbId,
  PortAnswer,
  PortRead,
  Subscriptions,
  TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  tenantIdSchema,
  type CallContext,
  type NotificationSending,
  type NotificationSubscriptions,
  type TenantId,
} from '@omne-harness/notification-contract'
import { DRB_SOURCE, ORDINARY_TYPES } from './source.ts'

export type SubscriptionReads = Readonly<{
  subscriptions(): NotificationSubscriptions | undefined
  sending(): NotificationSending | undefined
  consumers(): Consumers | undefined
  /** The tool call an asker acts in now, so Notification records the session and the call that subscribed. */
  callOf(asker: Asker): string | undefined
}>

const agentOf = (consumer: string) => ({ kind: 'agent', ref: consumer }) as const
const scopeOf = (drb: DrbId) => ({ kind: 'subject', equals: drb }) as const
const NOT_THERE: PortAnswer = { kind: 'unavailable', reason: 'Notification is not there' }
const NO_TENANT: PortAnswer = { kind: 'refused', reason: 'the tenant is no tenant of Notification' }
const NO_FILTER: PortAnswer = {
  kind: 'refused',
  reason: 'a DRB is subscribed to as a whole: it takes no filter',
}

const tenantOf = (tenant: DrbTenantId): TenantId | null => {
  const parsed = tenantIdSchema.safeParse(tenant)
  return parsed.success ? parsed.data : null
}

/** The consumer's own context: Notification lets an agent subscribe only itself. */
function agentContext(
  tenant: TenantId,
  consumer: string,
  principal: unknown,
  call?: string,
): CallContext {
  const actor = { kind: 'agent', recipient: agentOf(consumer) } as const
  return call === undefined
    ? { tenant, subject: principal, actor }
    : { tenant, subject: principal, actor, call }
}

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

/** DRB's subscriptions port over Notification: a session subscribes its own agent to one DRB as a scope
 * of the source `drb.drbs`; the closing of that scope ends it. */
export function drbSubscriptions(reads: SubscriptionReads): Subscriptions {
  return {
    async subscribe(asker, consumer, drb, filter) {
      if (filter !== null) return NO_FILTER
      const tenant = tenantOf(asker.tenant)
      if (tenant === null) return NO_TENANT
      const subscriptions = reads.subscriptions()
      if (subscriptions === undefined) return NOT_THERE
      const ctx = agentContext(tenant, consumer, asker.principal, reads.callOf(asker))
      const answers = []
      for (const type of ORDINARY_TYPES) {
        const change = {
          recipient: agentOf(consumer),
          source: DRB_SOURCE,
          type,
          scope: scopeOf(drb),
          level: 'weak',
          note: null,
          term: { kind: 'standing' },
        } as const
        answers.push(await subscriptions.set(ctx, change).catch(unknownOnThrow))
      }
      return joined(answers)
    },

    async unsubscribe(asker, consumer, drb) {
      const tenant = tenantOf(asker.tenant)
      if (tenant === null) return NO_TENANT
      const subscriptions = reads.subscriptions()
      if (subscriptions === undefined) return NOT_THERE
      const ctx = agentContext(tenant, consumer, asker.principal, reads.callOf(asker))
      const answers = []
      for (const type of ORDINARY_TYPES) {
        const key = { recipient: agentOf(consumer), source: DRB_SOURCE, type, scope: scopeOf(drb) }
        answers.push(await subscriptions.remove(ctx, key).catch(unknownOnThrow))
      }
      return joined(answers)
    },

    async prune(tenant, consumer, drbs) {
      if (drbs.length === 0) return { kind: 'done' }
      const notified = tenantOf(tenant)
      if (notified === null) return NO_TENANT
      const sending = reads.sending()
      if (sending === undefined) return NOT_THERE
      const ctx = { tenant: notified, subject: null, actor: { kind: 'system', source: DRB_SOURCE } }
      const pruning = { source: DRB_SOURCE, recipient: agentOf(consumer), scopes: [...drbs] }
      return joined([await sending.prune(ctx as CallContext, pruning).catch(unknownOnThrow)])
    },

    async of(tenant, drb): Promise<PortRead<readonly string[]>> {
      const notified = tenantOf(tenant)
      const subscriptions = reads.subscriptions()
      const consumers = reads.consumers()
      if (notified === null || subscriptions === undefined || consumers === undefined)
        return { kind: 'unavailable', reason: 'Notification or the sessions are not there' }
      const using = await consumers.using(tenant, [drb])
      if (using.kind !== 'read') return using
      const subscribed: string[] = []
      for (const { ref } of using.value) {
        const listed = await subscriptions
          .list(agentContext(notified, ref, null), agentOf(ref))
          .catch(unknownOnThrow)
        if (listed.kind !== 'done')
          return { kind: 'unavailable', reason: `Notification answered ${listed.kind}` }
        const on = listed.value.some(
          each =>
            each.source === DRB_SOURCE &&
            each.scope.kind === 'subject' &&
            each.scope.equals === drb &&
            each.level !== 'off',
        )
        if (on) subscribed.push(ref)
      }
      return { kind: 'read', value: subscribed }
    },
  }
}
