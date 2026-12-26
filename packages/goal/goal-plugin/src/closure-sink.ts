import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { GoalClosure, GoalClosures } from '@omne-harness/goal'
import type { GoalOutcome } from '@omne-harness/goal-contract'
import type { NotificationSending } from '@omne-harness/notification-contract'
import { notificationSendingKey } from '@omne-harness/notification-cordis-contract/cordis'
import type { ClosureEvent, GoalHost } from './host.ts'
import { GOAL_CLOSURES } from './closure-source.ts'
import { goalPartsKey } from './parts.ts'

const ENDED: Readonly<Record<GoalOutcome['kind'], string>> = {
  achieved: '达成了',
  exit: '照写定的退出收场了',
  unattainable: '达不成',
  stalled: '停滞了',
  'judge-unavailable': '查验的一方不可用',
  aborted: '中止了',
  cancelled: '取消了',
}

/** One closure as one event of the source. Handed again, its identity recalls it instead of sending twice. */
export function closureEvent(tenant: string, closure: GoalClosure): ClosureEvent {
  const { line, session, generation, outcome, purpose, exit, at } = closure
  return {
    tenant,
    source: GOAL_CLOSURES.name,
    eventId: `${line}:${String(generation)}`,
    type: 'closed',
    subject: line,
    at,
    title: `目标${ENDED[outcome.kind]}`,
    body: exit === null ? purpose : `${purpose}\n退出：${exit}`,
    locator: { kind: 'session', ref: session },
    named: [],
  }
}

/** Closures told through Notification under the source's own name. */
export function createGoalClosureSink(
  tell: GoalHost['tell'],
  sending: () => NotificationSending | undefined,
): GoalClosures {
  return { told: (tenant, closure) => tell(sending(), closureEvent(tenant, closure)) }
}

/** The side of goals that tells people a goal settled. Without Notification goals keep working and their closures stay owed. */
export const goalClosuresSide = (host: GoalHost): Plugin.Object => ({
  name: 'goal-closures',
  inject: [goalPartsKey],
  apply(ctx: Context) {
    ctx.inject([notificationSendingKey, goalPartsKey], child => {
      const closures = createGoalClosureSink(host.tell, () => child[notificationSendingKey])
      child.goalParts.mount({ closures })
    })
  },
})
