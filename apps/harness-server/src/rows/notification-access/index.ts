import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { NotificationFaces, NotificationPrincipals } from '@omne-harness/notification-access'
import { createNotificationAccessPlugin } from '@omne-harness/notification-access/cordis'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import {
  notificationCatalogKey,
  notificationChangesKey,
  notificationDestinationsKey,
  notificationInboxKey,
  notificationSendingKey,
  notificationSubscriptionsKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { instantTextOf } from '../../entry/time.ts'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'

/** A login that acts for a tenant is the person the tenant is: the actor is the owner. */
function principalsOf(ctx: Context): NotificationPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    contextOf: (principal, tenant) => ({
      tenant: tenantIdSchema.parse(tenant),
      subject: principal,
      actor: { kind: 'owner' },
    }),
  }
}

function facesOf(ctx: Context): NotificationFaces | undefined {
  const sending = ctx.get(notificationSendingKey)
  const inbox = ctx.get(notificationInboxKey)
  const subscriptions = ctx.get(notificationSubscriptionsKey)
  const destinations = ctx.get(notificationDestinationsKey)
  const catalog = ctx.get(notificationCatalogKey)
  return sending === undefined ||
    inbox === undefined ||
    subscriptions === undefined ||
    destinations === undefined ||
    catalog === undefined
    ? undefined
    : { sending, inbox, subscriptions, destinations, catalog }
}

/** Built when the row applies, so its clock is the time of this run. */
const pluginOf = (ctx: Context) =>
  createNotificationAccessPlugin({
    principals: principalsOf,
    faces: facesOf,
    changes: scope => scope.get(notificationChangesKey),
    now: () => instantTextOf(ctx, 'notification-access'),
  })

export const notificationAccessRow = defineRow({
  row: 'notification-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'notification-access',
    inject: [accessRegistryKey, principalIssuerKey],
    apply: (ctx: Context) => pluginOf(ctx).apply(ctx, undefined),
  },
})
