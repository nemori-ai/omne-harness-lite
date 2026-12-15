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
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { canvasHolder } from '../canvas/holder.ts'
import { createCanvasPileSink } from './sink.ts'
import { CANVAS_PILES } from './sources.ts'

/** The canvas as a source of notification: a pile changed. It requires nothing: it registers while
 * Notification and the canvas are there, and the process that holds a tenant tells its pile events. */
export const canvasNotificationRow = defineRow({
  row: 'canvas-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const holder = canvasHolder(ctx)
    const draining = new Set<Promise<unknown>>()
    const keys = [
      notificationSourcesKey,
      notificationSendingKey,
      canvasPileEventsKey,
      localityKey,
    ] as const
    ctx.inject([...keys], child => {
      child[notificationSourcesKey].register(CANVAS_PILES)
      const pileEvents = child[canvasPileEventsKey] as CanvasPileEventsService
      const locality = child.get(localityKey) as Locality
      const job = locality.job('canvas-piles', tenant => {
        const parsed = tenantIdSchema.safeParse(tenant)
        if (!parsed.success) return
        const run = pileEvents.drain(parsed.data).finally(() => draining.delete(run))
        draining.add(run)
      })
      const sink = createCanvasPileSink(
        () => child[notificationSendingKey],
        tenant => job.owns(tenant),
      )
      child.effect(() => {
        holder.pileChanges = sink
        return () => {
          job.withdraw()
          if (holder.pileChanges === sink) holder.pileChanges = null
        }
      }, 'canvas-notification.port')
    })
    return {
      async stop() {
        await Promise.allSettled(draining)
        return { kind: 'settled' as const }
      },
    }
  },
})
