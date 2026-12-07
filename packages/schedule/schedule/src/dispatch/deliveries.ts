import type {
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleDeliveryItem,
  ScheduleInstant,
  ScheduleNoticeAnswer,
  ScheduleNoticeEvent,
  ScheduleNoticeStanding,
  ScheduleOwner,
  ScheduleResultCarrier,
  ScheduleWork,
} from '@omne-harness/schedule-contract'
import { advanceNotice, type NoticeFacts } from './notices.ts'
import type { DispatchCommand } from './types.ts'

/** One delivery of a concluded Job and how far it got: the same table as a notice, under its own operation key. */
export type DispatchDelivery = Readonly<{ delivery: ScheduleDelivery; facts: NoticeFacts }>

/** The two events a published result tells its audience. */
export type ResultNoticeEvent = Extract<ScheduleNoticeEvent, 'result.notify' | 'result.inbox'>

/** The event one delivery's step makes happen: a publication that took tells its audience as the result policy's attention asks; silent, and an internal audience (silent by the contract), tell none. */
export function resultNoticeOf(
  work: ScheduleWork | null,
  item: ScheduleDeliveryItem,
  next: NoticeFacts,
): ResultNoticeEvent | null {
  if (work?.kind !== 'agent' || item !== 'publication' || next.state !== 'handed') return null
  const { attention } = work.resultPolicy
  if (attention === 'silent') return null
  return attention === 'notify' ? 'result.notify' : 'result.inbox'
}

export type DeliveryPorts = Readonly<{
  owner: ScheduleOwner
  carrier: ((carrier: ScheduleResultCarrier) => ScheduleDeliveryCarrier | undefined) | undefined
  commit(command: DispatchCommand): Promise<boolean>
}>

const answerOf = async (
  carrier: ScheduleDeliveryCarrier,
  item: DispatchDelivery,
): Promise<ScheduleNoticeAnswer | ScheduleNoticeStanding> => {
  try {
    return item.facts.state === 'unknown'
      ? await carrier.query(item.delivery)
      : await carrier.hand(item.delivery)
  } catch {
    return { kind: 'unknown' }
  }
}

/** Hands one delivery to its carrier, or asks after an unknown one first and hands it again only when the carrier has none. The Job and the other deliveries are never touched. */
export async function handDelivery(
  ports: DeliveryPorts,
  item: DispatchDelivery,
  at: ScheduleInstant,
): Promise<number> {
  const carrier = ports.carrier?.(item.delivery.carrier)
  if (carrier === undefined) return 0
  if (item.facts.state !== 'pending' && item.facts.state !== 'unknown') return 0
  const step = advanceNotice(item.facts, await answerOf(carrier, item))
  if (step.kind !== 'move') return 0
  const command: DispatchCommand = {
    kind: 'delivery',
    owner: ports.owner,
    jobId: item.delivery.jobId,
    item: item.delivery.item satisfies ScheduleDeliveryItem,
    from: item.facts,
    next: step.next,
    at,
  }
  return Number(await ports.commit(command))
}
