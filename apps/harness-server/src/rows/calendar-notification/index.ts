import type { Context } from '@deepseek-ai/cordis'
import { CALENDAR_SUPPLY_RISK_KEY, calendarSupplySource } from '@omne-harness/calendar-adapters'
import { notificationSourcesKey } from '@omne-harness/notification-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { publishStandingItems, standingItemsBinding } from '../notification/standing.ts'

/** The calendar as a source of notification; without this row the calendar works and is no source.
 * It requires nothing: it registers while Notification's rows are there, and stays idle without them. */
export const calendarNotificationRow = defineRow({
  row: 'calendar-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    ctx.inject([notificationSourcesKey], child => {
      child[notificationSourcesKey].register(calendarSupplySource)
    })
    // The risks are the same for every tenant; they change with a supply run, and the calendar tells when they did.
    publishStandingItems(
      ctx,
      { needs: [standingItemsBinding(CALENDAR_SUPPLY_RISK_KEY)] },
      changed => ctx.on('harness-server/calendar-supply-risks', () => changed()),
    )
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
