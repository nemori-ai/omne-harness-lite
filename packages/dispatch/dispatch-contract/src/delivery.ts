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

type Told = Pick<Dispatch, 'delivery' | 'mode' | 'isolation' | 'stop'>

/** What a workflow, and work in copies, came to is told once its run is confirmed to have stopped. */
export const isToldWhenStopped = ({ mode, isolation }: Pick<Told, 'mode' | 'isolation'>): boolean =>
  mode === 'workflow' || isolation !== null

export function deliveryDue(dispatch: Told): boolean {
  const isHeld = dispatch.stop === 'requested' && isToldWhenStopped(dispatch)
  return dispatch.delivery?.kind === 'pending' && !isHeld
}

/** Only the answer "closed" sends a report on to its second place: while the wait cannot be read, nothing moves. `isAfterWord`: the wait may have taken an earlier word, so its "delivered" may be of that one. */
export function settleWait(
  dispatch: Told & Pick<Dispatch, 'state'>,
  wait: WaitAnswer,
): DeliveryStep {
  if (!deliveryDue(dispatch) || wait === 'unreadable') return HOLD
  const { state, delivery } = dispatch
  const isAfterWord = delivery?.kind === 'pending' && delivery.isAfterWord === true
  if (state === 'reported' && (isAfterWord || wait === 'closed')) return { kind: 'send-input' }
  if (state === 'failed' && isAfterWord) return { kind: 'send-input' }
  return record(wait === 'closed' ? { kind: 'wait-closed' } : { kind: 'delivered', to: 'result' })
}

type Handed = Extract<Delivery, { kind: 'pending' }>

/** The place of what was handed over. Null: something else is to be handed over by now, or nothing. */
export function deliveryPlaced(
  dispatch: Dispatch,
  handed: Handed,
  delivery: Exclude<Delivery, Handed>,
): Dispatch | null {
  const due = dispatch.delivery
  const isSame = due?.kind === 'pending' && due.isAfterWord === handed.isAfterWord
  return isSame ? Object.freeze({ ...dispatch, delivery }) : null
}

/** The second place of a report is the dispatching work. A send made again is recognised there, so nothing is looked up before it. */
export function settleSend(sent: ReportSent): DeliveryStep {
  if (sent === 'unknown') return HOLD
  return record(sent === 'arrived' ? { kind: 'delivered', to: 'input' } : { kind: 'undeliverable' })
}
