import type { Context } from '@deepseek-ai/cordis'
import {
  tenantIdSchema,
  type Asker,
  type DrbServices,
  type TenantId as DrbTenantId,
} from '@omne-harness/drb-contract'
import {
  drbChangesKey,
  drbKey,
  drbPortsKey,
  type DrbChangesService,
  type DrbPortsService,
} from '@omne-harness/drb-cordis-contract/cordis'
import type {
  NotificationSending,
  NotificationSubscriptions,
} from '@omne-harness/notification-contract'
import {
  notificationSendingKey,
  notificationSourcesKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import {
  liveCallKey,
  liveCallOrigin,
  liveCalls,
  lentOrigins,
  type CallOrigin,
} from '../tool-bindings/live-calls.ts'
import { drainOutbox, serialDrains, withFirstPass, type OutboxReads } from './outbox.ts'
import { drbAdmission, drbSource } from './source.ts'
import { conversationOf } from '../notification/conversation.ts'
import { publishStandingItems } from '../notification/standing.ts'
import { unsettledContribution } from './standing.ts'
import { drbSubscriptions } from './subscriptions.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { HEEDED } from '../work-unit/heeded.ts'

/** The session and the tool call whose access is the asker's principal, while that call is open. */
function originOf(ctx: Context) {
  const origin = liveCallOrigin(ctx)
  return (asker: Asker): CallOrigin | undefined => {
    for (const [key, live] of liveCalls(ctx))
      if (live.principal === asker.principal)
        return origin((JSON.parse(key) as [string, string])[0], live.call)
    return undefined
  }
}

/** Names who a write is for while it runs, for Notification's record of who made the subscription. */
function lending(ctx: Context) {
  return async <T>(tenant: string, origin: CallOrigin, run: () => Promise<T>): Promise<T> => {
    const key = liveCallKey(tenant, origin.call)
    lentOrigins(ctx).set(key, origin)
    try {
      return await run()
    } finally {
      lentOrigins(ctx).delete(key)
    }
  }
}

/** DRB as a source of notification: the source `drb.drbs`, DRB's subscriptions port, and its outbox
 * handed over by the process that holds the tenant. Without it DRB keeps its outbox. */
export const drbNotificationRow = defineRow({
  row: 'drb-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const draining = new Set<Promise<unknown>>()
    const keys = [
      notificationSourcesKey,
      notificationSendingKey,
      notificationSubscriptionsKey,
      drbKey,
      drbPortsKey,
      drbChangesKey,
      localityKey,
    ] as const
    // 收尾没收完 changes when a close starts a settle and when a settle moves on.
    ctx.inject([drbChangesKey], child => {
      const services = () => child.get(drbKey) as DrbServices | undefined
      const changes = child.get(drbChangesKey) as DrbChangesService
      publishStandingItems(child, unsettledContribution(services), (_said, changed) => {
        const offChanges = changes.subscribe((tenant, write) => {
          if (write === undefined || write === 'close' || write === 'pending') changed(tenant)
        })
        const fork = child.inject([localityKey], local => {
          local.effect(() => {
            const locality = local.get(localityKey) as Locality
            const signal = locality.signal('drb.noticed', { participants: HEEDED.DRBS })
            const unsub = signal.subscribe(tenant => changed(tenant))
            return () => {
              unsub()
              signal.withdraw()
            }
          }, 'drb-notification.noticed')
        })
        return () => {
          offChanges()
          void fork.dispose()
        }
      })
    })
    ctx.inject([...keys], child => {
      const services = () => child.get(drbKey) as DrbServices | undefined
      const sending = () => child.get(notificationSendingKey) as NotificationSending | undefined
      const subscriptions = () =>
        child.get(notificationSubscriptionsKey) as NotificationSubscriptions | undefined
      const ports = child.get(drbPortsKey) as DrbPortsService
      child[notificationSourcesKey].register(drbSource(drbAdmission(services)))
      ports.attach(
        'subscriptions',
        drbSubscriptions({
          subscriptions,
          consumers: () => ports.current().consumers,
          originOf: originOf(child),
          lend: lending(child),
        }),
      )
      const reads: OutboxReads = { services, sending, conversation: conversationOf(child) }
      const drain = serialDrains(withFirstPass(reads, tenant => drainOutbox(reads, tenant)))
      const locality = child.get(localityKey) as Locality
      const job = locality.job('drb-outbox', tenant => {
        const parsed = tenantIdSchema.safeParse(tenant)
        if (!parsed.success) return
        const run = drain(parsed.data as DrbTenantId).finally(() => draining.delete(run))
        draining.add(run)
      })
      child.effect(() => job.withdraw, 'drb-notification.outbox')
      const changes = child.get(drbChangesKey) as DrbChangesService
      child.effect(
        () => changes.subscribe(tenant => void job.wake(tenant)),
        'drb-notification.drain',
      )
    })
    return {
      async stop() {
        await Promise.allSettled(draining)
        return { kind: 'settled' as const }
      },
    }
  },
})
