import type { Context } from '@deepseek-ai/cordis'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import type { ScheduleQueries } from '@omne-harness/schedule-contract'
import {
  scheduleCarriersKey,
  scheduleQueriesKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { archiveAwaitingContribution } from './archive-standing.ts'
import { createReturnCarrier } from './returns.ts'
import { createScheduleNoticeSink } from './sink.ts'
import { SCHEDULE_SOURCES } from './sources.ts'

/** The schedule as a source of notification, the carrier its events are handed to, and the carrier of the returns of timed handoffs.
 * It requires nothing: it registers while both Notification and the schedule are there, and stays idle otherwise. */
export const scheduleNotificationRow = defineRow({
  row: 'schedule-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    ctx.inject([notificationSourcesKey, notificationSendingKey, scheduleCarriersKey], child => {
      for (const source of SCHEDULE_SOURCES) child[notificationSourcesKey].register(source)
      child[scheduleCarriersKey].registerNotices(
        createScheduleNoticeSink(() => child[notificationSendingKey]),
      )
      child[scheduleCarriersKey].register(
        { kind: 'return', ref: null },
        createReturnCarrier(() => child[notificationSendingKey]),
      )
    })
    // 归档等确认 is bound only while Notification is there to read it.
    ctx.inject([notificationSourcesKey, runtimeContextTenantBlocksKey], child => {
      const queries = () => child.get(scheduleQueriesKey, false) as ScheduleQueries | undefined
      child[runtimeContextTenantBlocksKey].register(archiveAwaitingContribution(queries))
    })
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
