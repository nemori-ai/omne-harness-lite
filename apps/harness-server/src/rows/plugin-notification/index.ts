import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { CATALOG, list, type Contract, type Registry } from '@omne-harness/dynamis'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import {
  NOTHING,
  arrivalRequest,
  arrivals,
  tellArrivals,
  tenantPointsOf,
  type Arrival,
  type ExtensionShape,
  type TenantPoints,
} from './arrivals.ts'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { instantTextOf } from '../../entry/time.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { publishStandingItems, standingItemsBinding } from '../notification/standing.ts'
import { pluginReportsKey, type PluginReportsService } from '../plugin-access/reports-service.ts'
import { pluginEffectPorts } from '../plugin-host/effect-ports.ts'
import { notificationsPortEntry } from './port.ts'
import { EXTENSIONS_SOURCE, PLUGIN_LOAD_FAILURES_KEY, loadFailuresBlock } from './standing.ts'

/** The server points declared now and the categories registered now, each with what it says of itself. */
function shapeOf(ctx: Context): ExtensionShape | undefined {
  const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
  const view = ctx.get(assetCategoriesKey)?.view
  const declared = registry && list<Contract>(registry, CATALOG, null, [])
  if (declared?.kind !== 'read' || view === undefined) return undefined
  const points = declared.items.filter(({ entry }) => entry.item.tree === 'server')
  return {
    points: new Map(points.map(({ entry }) => [entry.item.name, entry.item.summary])),
    categories: new Map(view.list(null).map(each => [each.category, each.display.summary])),
  }
}

/** Tells one tenant what arrived, as the source itself and from the process that holds the tenant; Notification judges it as any send. */
async function tellTenant(
  ctx: Context,
  tenant: string,
  news: readonly Arrival[],
  warn: (line: string) => void,
) {
  const source = EXTENSIONS_SOURCE.name
  const sending = ctx.get(notificationSendingKey)
  const id = tenantIdSchema.safeParse(tenant)
  if (sending === undefined || !id.success) return
  const context = { tenant: id.data, subject: null, actor: { kind: 'system', source } } as const
  const at = () => instantTextOf(ctx, 'plugin-notification')
  const telling = {
    owns: async (asked: string) =>
      (ctx.get(localityKey, false) as Locality | undefined)?.ownsTenant(asked) ?? true,
    send: async (arrival: Arrival) =>
      (await sending.send(context, arrivalRequest(source, tenant, arrival, at()))).kind,
    warn,
  }
  await tellArrivals(telling, tenant, news)
}

async function announce(ctx: Context, news: readonly Arrival[], warn: (line: string) => void) {
  const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown> | undefined
  const principal: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
  if (directory === undefined) return warn('extension arrivals: the tenant listing is not there')
  await openRegisteredTenants('extension arrivals', {
    listing: () => directory.enumerate({ principal }),
    open: tenant => tellTenant(ctx, tenant, news, warn),
    warn,
  })
}

/** The extensions as a source of notification: a held plugin a client could not load is a standing item of its tenant.
 * It requires nothing: it registers while Notification's rows are there, and stays idle without them. */
export const pluginNotificationRow = defineRow({
  row: 'plugin-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const { listed, server } = pluginEffectPorts(ctx)
    const block = loadFailuresBlock({
      tenantText(tenant) {
        const text = tenantCodec.encode(tenant as TenantId)
        return text.ok ? text.value : null
      },
      listed,
      reports: async tenant => {
        const reports = ctx.get(pluginReportsKey) as PluginReportsService | undefined
        const held = await reports?.heldReportsOf(tenant)
        return held === 'unavailable' ? undefined : held
      },
      server,
      now: () => instantTextOf(ctx, 'plugin-notification'),
    })
    ctx.inject([notificationSourcesKey], child => {
      child[notificationSourcesKey].register(EXTENSIONS_SOURCE)
    })
    // A load failure is what a client reported: the items change when a client reports or leaves.
    ctx.inject([pluginReportsKey], child => {
      const failures = { blocks: [block], needs: [standingItemsBinding(PLUGIN_LOAD_FAILURES_KEY)] }
      publishStandingItems(child, failures, changed =>
        (child.get(pluginReportsKey) as PluginReportsService).watch(changed),
      )
    })
    ctx.inject(
      [dynamisKey],
      child => void (child.get(dynamisKey) as DynamisService).put([notificationsPortEntry(ctx)]),
    )
    // What is there once every row is up is the baseline: only what arrives later is told.
    let seen: ExtensionShape | undefined
    let seenOf: TenantPoints = new Map()
    let telling: Promise<void> = Promise.resolve()
    const warn = (line: string): void => ctx.logger('plugin-notification').warn(line)
    const later = (job: () => Promise<void>): void => {
      telling = telling.then(job).catch(() => undefined)
    }
    ctx.on('dynamis-cordis/changed', (registry: Registry) => {
      const shape = seen === undefined ? undefined : shapeOf(ctx)
      if (seen === undefined || shape === undefined) return
      const news = arrivals(seen, shape)
      seen = shape
      if (news.length > 0) later(() => announce(ctx, news, warn))
      const before = seenOf
      seenOf = tenantPointsOf(registry)
      for (const [tenant, now] of seenOf) {
        const own = arrivals(before.get(tenant) ?? NOTHING, now)
        if (own.length > 0) later(() => tellTenant(ctx, tenant, own, warn))
      }
    })
    return {
      async start() {
        seen = shapeOf(ctx)
        seenOf = tenantPointsOf((ctx.get(dynamisKey) as DynamisService | undefined)?.registry())
      },
      async stop() {
        await telling
        return { kind: 'settled' as const }
      },
    }
  },
})
