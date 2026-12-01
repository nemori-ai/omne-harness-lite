import type { Context } from '@deepseek-ai/cordis'
import {
  canvasPileEventsKey,
  type CanvasPileEventsService,
} from '@omne-harness/canvas-cordis-contract/cordis'
import { tenantIdSchema } from '@omne-harness/canvas-contract'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { defineRow } from '../../row.ts'
import { canvasHolder } from '../canvas/holder.ts'
import { openRegisteredTenants } from '../registered-tenants.ts'
import { createCanvasPileSink } from './sink.ts'
import { CANVAS_PILES } from './sources.ts'

/** Tells each registered tenant's pile events kept while nobody could take them. */
async function drainAll(
  ctx: Context,
  pileEvents: CanvasPileEventsService,
  warn: (line: string) => void,
) {
  const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown> | undefined
  const principal: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
  if (directory === undefined) return warn('canvas piles: the tenant listing is not there')
  await openRegisteredTenants('canvas piles', {
    listing: () => directory.enumerate({ principal }),
    open: tenant => pileEvents.drain(tenantIdSchema.parse(tenant)),
    warn,
  })
}

/** The canvas as a source of notification: a pile changed. It requires nothing: it registers while
 * Notification and the canvas are there; without it the canvas works and keeps its pile events. */
export const canvasNotificationRow = defineRow({
  row: 'canvas-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const holder = canvasHolder(ctx)
    const warn = (line: string) => ctx.logger('canvas-notification').warn(line)
    let draining: Promise<void> = Promise.resolve()
    ctx.inject([notificationSourcesKey, notificationSendingKey, canvasPileEventsKey], child => {
      child[notificationSourcesKey].register(CANVAS_PILES)
      const sink = createCanvasPileSink(() => child[notificationSendingKey])
      child.effect(() => {
        holder.pileChanges = sink
        return () => {
          if (holder.pileChanges === sink) holder.pileChanges = null
        }
      }, 'canvas-notification.port')
      draining = drainAll(child, child[canvasPileEventsKey], warn).catch(() => {})
    })
    return {
      async stop() {
        await draining
        return { kind: 'settled' as const }
      },
    }
  },
})
