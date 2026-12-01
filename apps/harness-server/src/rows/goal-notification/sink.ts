import type { GoalClosure, GoalClosures } from '@omne-harness/goal'
import type { GoalOutcome } from '@omne-harness/goal-contract'
import type { NotificationSending } from '@omne-harness/notification-contract'
import { sendAsSource, type SourceEvent } from '../notification/source-send.ts'
import { GOAL_CLOSURES } from './sources.ts'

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
export function closureEvent(tenant: string, closure: GoalClosure): SourceEvent {
  const { session, generation, outcome, purpose, exit, at } = closure
  return {
    tenant,
    source: GOAL_CLOSURES.name,
    eventId: `${session}:${String(generation)}`,
    type: 'closed',
    subject: session,
    at,
    title: `目标${ENDED[outcome.kind]}`,
    body: exit === null ? purpose : `${purpose}\n退出：${exit}`,
    locator: { kind: 'session', ref: session },
    named: [],
  }
}

/** Closures told through Notification under the source's own name. */
export function createGoalClosureSink(
  sending: () => NotificationSending | undefined,
): GoalClosures {
  return { told: (tenant, closure) => sendAsSource(sending(), closureEvent(tenant, closure)) }
}
