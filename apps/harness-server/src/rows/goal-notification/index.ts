import type { Context } from '@deepseek-ai/cordis'
import {
  notificationSendingKey,
  notificationSourcesKey,
} from '@omne-harness/notification-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { goalHolder } from '../goal/holder.ts'
import { createGoalClosureSink } from './sink.ts'
import { GOAL_CLOSURES } from './sources.ts'

/** Goals as a source of notification. It requires nothing: it registers while Notification is there;
 * without it goals keep working and their closures stay owed. */
export const goalNotificationRow = defineRow({
  row: 'goal-notification',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    const holder = goalHolder(ctx)
    ctx.inject([notificationSourcesKey, notificationSendingKey], child => {
      child[notificationSourcesKey].register(GOAL_CLOSURES)
      const sink = createGoalClosureSink(() => child[notificationSendingKey])
      holder.closures = sink
      child.effect(() => () => {
        if (holder.closures === sink) holder.closures = null
      })
    })
    return {
      stop: async () => {
        holder.closures = null
        return { kind: 'settled' as const }
      },
    }
  },
})
