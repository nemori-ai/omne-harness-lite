import type { Delivery, Dispatch } from './values.ts'

/** What Tool answered when the outcome was handed to the wait of the dispatching call. */
export type WaitAnswer = 'delivered' | 'closed' | 'unreadable'

/** What the send of a report to the dispatching work came to. `gone`: its session is archived, or is not there. */
export type ReportSent = 'arrived' | 'gone' | 'unknown'

export type DeliveryStep =
  | Readonly<{ kind: 'record'; delivery: Exclude<Delivery, { kind: 'pending' }> }>
  | Readonly<{ kind: 'send-input' }>
  | Readonly<{ kind: 'hold' }>

const HOLD: DeliveryStep = Object.freeze({ kind: 'hold' })
const record = (delivery: Exclude<Delivery, { kind: 'pending' }>): DeliveryStep => ({
  kind: 'record',
  delivery,
})

export function deliveryDue(dispatch: Pick<Dispatch, 'delivery'>): boolean {
  return dispatch.delivery?.kind === 'pending'
}

/** Only the answer "closed" sends a report on to its second place: while the wait cannot be read, nothing moves. */
export function settleWait(
  dispatch: Pick<Dispatch, 'state' | 'delivery'>,
  wait: WaitAnswer,
): DeliveryStep {
  if (!deliveryDue(dispatch) || wait === 'unreadable') return HOLD
  if (wait === 'delivered') return record({ kind: 'delivered', to: 'result' })
  return dispatch.state === 'reported' ? { kind: 'send-input' } : record({ kind: 'wait-closed' })
}

/** The second place of a report is the dispatching work. A send made again is recognised there, so nothing is looked up before it. */
export function settleSend(sent: ReportSent): DeliveryStep {
  if (sent === 'unknown') return HOLD
  return record(sent === 'arrived' ? { kind: 'delivered', to: 'input' } : { kind: 'undeliverable' })
}
