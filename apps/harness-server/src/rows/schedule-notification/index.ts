import type { Context } from '@deepseek-ai/cordis'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import type { ScheduleQueries } from '@omne-harness/schedule-contract'
import {
  scheduleCarriersKey,
  scheduleQueriesKey,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { z } from 'zod'
import { localityKey } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { conversationOf } from '../notification/conversation.ts'
import { publishStandingItems } from '../notification/standing.ts'
import { elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'
import { archiveAwaitingContribution } from './archive-standing.ts'
import { createReturnCarrier } from './returns.ts'
import { createScheduleNoticeSink } from './sink.ts'
import { SCHEDULE_SOURCES } from './sources.ts'

/** `askedChars`: how much of what was asked for a return tells the agent. */
const rowConfig = z.strictObject({ askedChars: z.int().positive() })

/** The schedule as a source of notification, the carrier its events are handed to, and the carrier of the returns of timed handoffs.
 * It requires nothing: it registers while both Notification and the schedule are there, and stays idle otherwise. */
export const scheduleNotificationRow = defineRow({
  row: 'schedule-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: rowConfig,
  async body(ctx: Context, raw) {
    const { askedChars } = rowConfig.parse(raw)
    ctx.inject([notificationSourcesKey, notificationSendingKey, scheduleCarriersKey], child => {
      const conversation = conversationOf(child)
      for (const source of SCHEDULE_SOURCES) child[notificationSourcesKey].register(source)
      child[scheduleCarriersKey].registerNotices(
        createScheduleNoticeSink(() => child[notificationSendingKey], conversation),
      )
      child[scheduleCarriersKey].register(
        { kind: 'return', ref: null },
        createReturnCarrier(() => child[notificationSendingKey], askedChars, conversation),
      )
    })
    // 归档等确认 opens when a schedule is made and closes when its owner answers: both are management commands.
    const queries = () => ctx.get(scheduleQueriesKey, false) as ScheduleQueries | undefined
    let changed: ((tenant?: string) => void) | undefined
    publishStandingItems(
      ctx,
      archiveAwaitingContribution(queries, conversationOf(ctx)),
      (_said, told) => {
        changed = told
        const off = ctx.on('schedule-cordis-contract/managed', tenant => told(tenant))
        return () => {
          off()
          changed = undefined
        }
      },
    )
    // A management command may run in another process.
    ctx.inject([localityKey], child => {
      child.effect(
        () => elsewhereOf(child, { participants: HEEDED.JOBS })(tenant => changed?.(tenant)),
        'schedule-notification.noticed',
      )
    })
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
