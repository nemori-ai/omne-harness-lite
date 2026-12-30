import {
  tenantIdSchema,
  type CallContext,
  type NotificationSending,
  type SendIdentityInput,
} from '@omne-harness/notification-contract'
import type {
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleNoticeStanding,
} from '@omne-harness/schedule-contract'
import type { ConversationOf } from '../notification/conversation.ts'
import { sendAsSource, type SourceEvent } from '../notification/source-send.ts'
import { SCHEDULE_HANDOFFS } from './sources.ts'

const ENDED: Readonly<Record<ScheduleDelivery['outcome'], string>> = {
  succeeded: '做完了',
  failed: '失败了',
  cancelled: '取消了',
}

function clipped(words: string, most: number): string {
  const points = Array.from(words)
  return points.length <= most ? words : `${points.slice(0, most).join('')}…`
}

const identityOf = (tenant: string, delivery: ScheduleDelivery): SendIdentityInput => ({
  tenant,
  source: SCHEDULE_HANDOFFS.name,
  eventId: delivery.operationKey,
})

/** The return of a timed handoff as one report of `schedule.handoffs`, named to the agent of the master session; its body is what was asked for and where the original report is, not a copy of it. Null when there is no tenant or no master to name. */
export function returnEvent(
  delivery: ScheduleDelivery,
  askedChars: number,
  place: string | null = null,
): SourceEvent | null {
  if (delivery.owner.kind !== 'tenant' || delivery.target === null) return null
  const { tenant, eventId } = identityOf(delivery.owner.tenantId, delivery)
  const { asked } = delivery
  const where = [
    ...(asked === null ? [] : [`当初交代的：${clipped(asked, askedChars)}`]),
    `作业：${delivery.jobId}`,
    ...(delivery.executionRef === null ? [] : [`会话：${delivery.executionRef}`]),
    ...(delivery.reason === null || delivery.reason === '' ? [] : [`原因：${delivery.reason}`]),
  ]
  return {
    tenant,
    source: SCHEDULE_HANDOFFS.name,
    eventId,
    type: 'report',
    subject: delivery.scheduleId ?? delivery.jobId,
    place,
    at: delivery.at,
    title: `${delivery.label ?? '定时交接'} ${ENDED[delivery.outcome]}`,
    body: where.join('\n'),
    locator: { kind: 'job', ref: delivery.jobId },
    named: [{ kind: 'agent', ref: delivery.target }],
  }
}

/** The carrier of returns: it sends through Notification as the system under `schedule.handoffs`, and asks after a send by the same identity before anything is sent again. */
export function createReturnCarrier(
  sending: () => NotificationSending | undefined,
  askedChars: number,
  conversation: ConversationOf,
): ScheduleDeliveryCarrier {
  return {
    async hand(delivery) {
      const { owner, target } = delivery
      const place =
        owner.kind === 'tenant' && target !== null
          ? await conversation(owner.tenantId, target)
          : null
      const event = returnEvent(delivery, askedChars, place)
      if (event === null) return { kind: 'refused', reason: 'no tenant or no master session' }
      return sendAsSource(sending(), event)
    },
    async query(delivery): Promise<ScheduleNoticeStanding> {
      const service = sending()
      const tenant = delivery.owner.kind === 'tenant' ? delivery.owner.tenantId : null
      if (tenant === null || service === undefined) return { kind: 'unknown' }
      const identity = identityOf(tenant, delivery)
      const context: CallContext = {
        tenant: tenantIdSchema.parse(tenant),
        subject: null,
        actor: { kind: 'system', source: SCHEDULE_HANDOFFS.name },
      }
      const answer = await service
        .querySend(context, identity)
        .catch(() => ({ kind: 'unknown' }) as const)
      if (answer.kind !== 'done') return { kind: 'unknown' }
      return answer.value.kind === 'accepted'
        ? { kind: 'taken', ref: identity.eventId }
        : { kind: 'absent' }
    },
  }
}
