import type { Context } from '@deepseek-ai/cordis'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { dispatchHolder } from '../dispatch/holder.ts'
import { conversationOf } from '../notification/conversation.ts'
import { createDispatchReportsSink } from './sink.ts'
import { DISPATCH_REPORTS } from './sources.ts'

/** Dispatch as a source of notification; without this row dispatch works and its events stay owed.
 * It requires nothing: it registers and tells while Notification is there, and stays idle otherwise. */
export const dispatchNotificationRow = defineRow({
  row: 'dispatch-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const holder = dispatchHolder(ctx)
    ctx.inject([notificationSourcesKey, notificationSendingKey], child => {
      child[notificationSourcesKey].register(DISPATCH_REPORTS)
      const sink = createDispatchReportsSink(
        () => child[notificationSendingKey],
        conversationOf(child),
      )
      child.effect(() => {
        holder.reports = sink
        return () => {
          if (holder.reports === sink) holder.reports = null
        }
      }, 'dispatch.reports')
    })
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
