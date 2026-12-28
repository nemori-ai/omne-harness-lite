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

export const isAfterWord = ({ delivery }: Pick<Told, 'delivery'>): boolean =>
  delivery?.kind === 'pending' && delivery.isAfterWord === true

// A call that stopped waiting was told that a word of its work still comes: the report, or that there is none. A stopped workflow was told that nothing follows, and whoever takes work back knows it.
const owesAWord = (dispatch: Told & Pick<Dispatch, 'state'>): boolean =>
  isAfterWord(dispatch) ||
  dispatch.state === 'reported' ||
  (dispatch.state === 'failed' && dispatch.mode !== 'workflow')

/** Only the answer "closed" sends an outcome on to its second place: while the wait cannot be read, nothing moves. */
export function settleWait(
  dispatch: Told & Pick<Dispatch, 'state'>,
  wait: WaitAnswer,
): DeliveryStep {
  if (!deliveryDue(dispatch) || wait === 'unreadable') return HOLD
  if (wait === 'delivered') return record({ kind: 'delivered', to: 'result' })
  return owesAWord(dispatch) ? { kind: 'send-input' } : record({ kind: 'wait-closed' })
}

export function deliveryPlaced(
  dispatch: Dispatch,
  handed: Dispatch['state'],
  delivery: Exclude<Delivery, { kind: 'pending' }>,
): Dispatch | null {
  const isStillDue = dispatch.delivery?.kind === 'pending' && dispatch.state === handed
  return isStillDue ? Object.freeze({ ...dispatch, delivery }) : null
}

/** The second place of a report is the dispatching work. A send made again is recognised there, so nothing is looked up before it. */
export function settleSend(sent: ReportSent): DeliveryStep {
  if (sent === 'unknown') return HOLD
  return record(sent === 'arrived' ? { kind: 'delivered', to: 'input' } : { kind: 'undeliverable' })
}
