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
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { defineRow } from '../../row.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import {
  liveCallKey,
  liveCallOrigin,
  liveCalls,
  lentOrigins,
  type CallOrigin,
} from '../tool-bindings/live-calls.ts'
import { drainOutbox, serialDrains, withFirstPass, type OutboxReads } from './outbox.ts'
import { drbAdmission, drbSource } from './source.ts'
import { unsettledContribution } from './standing.ts'
import { drbSubscriptions } from './subscriptions.ts'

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
 * handed over after every DRB commit and once per tenant at start. Without it DRB keeps its outbox. */
export const drbNotificationRow = defineRow({
  row: 'drb-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const warn = (line: string) => ctx.logger('drb-notification').warn(line)
    let draining: Promise<unknown> = Promise.resolve()
    const keys = [
      notificationSourcesKey,
      notificationSendingKey,
      notificationSubscriptionsKey,
      drbKey,
      drbPortsKey,
      drbChangesKey,
    ] as const
    // 收尾没收完 is bound only while Notification is there to read it.
    ctx.inject([notificationSourcesKey, runtimeContextTenantBlocksKey], child => {
      const services = () => child.get(drbKey) as DrbServices | undefined
      child[runtimeContextTenantBlocksKey].register(unsettledContribution(services))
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
      const reads: OutboxReads = { services, sending }
      const drain = serialDrains(withFirstPass(reads, tenant => drainOutbox(reads, tenant)))
      const changes = child.get(drbChangesKey) as DrbChangesService
      child.effect(() => changes.subscribe(tenant => void drain(tenant)), 'drb-notification.drain')
      const directory = child.get(tenantDomainsKey) as TenantDomains<unknown> | undefined
      if (directory === undefined) return warn('drb outbox: the tenant listing is not there')
      draining = openRegisteredTenants('drb outbox', {
        listing: () =>
          directory.enumerate({ principal: child.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY) }),
        open: tenant => {
          const parsed = tenantIdSchema.safeParse(tenant)
          return parsed.success ? drain(parsed.data as DrbTenantId) : undefined
        },
        warn,
      }).catch(() => {})
    })
    return {
      async stop() {
        await draining
        return { kind: 'settled' as const }
      },
    }
  },
})
