import type {
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleNoticeAnswer,
} from '@omne-harness/schedule-contract'

/** The answer of the publication in the Job's own session: what the goal delivered is read through the Job, so it stands once the Job succeeded and never stands otherwise. */
function published(delivery: ScheduleDelivery): ScheduleNoticeAnswer {
  if (delivery.outcome === 'succeeded') return { kind: 'taken', ref: delivery.operationKey }
  return {
    kind: 'refused',
    reason: `the Job ${delivery.outcome}: it has no final result to publish`,
  }
}

export const SESSION_PUBLICATION_CARRIER: ScheduleDeliveryCarrier = {
  hand: async delivery => published(delivery),
  query: async delivery => {
    const answer = published(delivery)
    return answer.kind === 'taken' ? answer : { kind: 'absent' }
  },
}
