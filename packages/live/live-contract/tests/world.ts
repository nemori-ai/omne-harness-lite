import { decide, openLeg, type LegOperation, type OfferOperation } from '../src/decide.ts'
import type { Leg, LegRef } from '../src/values.ts'

export const REF: LegRef = { tenant: 't', session: 's', leg: 'l1' }
export const FRESH: LegRef = { tenant: 't', session: 's', leg: 'l2' }
export const SAME_REQUEST: OfferOperation = {
  op: 'offer',
  login: 'me',
  request: 'r1',
  offer: 'o1',
  fresh: FRESH,
}
export const NEW_REQUEST: OfferOperation = { ...SAME_REQUEST, request: 'r2', offer: 'o2' }
export const OTHER_LOGIN: OfferOperation = { ...SAME_REQUEST, login: 'other', request: 'r1' }

function executed(leg: Leg, operation: LegOperation): Leg {
  const decision = decide(leg, operation)
  if (decision.kind !== 'execute' || decision.legs[0] === undefined) throw new Error(decision.kind)
  return decision.legs[0]
}

function first(): Leg {
  const decision = openLeg({ ...SAME_REQUEST, fresh: REF })
  if (decision.kind !== 'execute' || decision.legs[0] === undefined) throw new Error(decision.kind)
  return decision.legs[0]
}

export const READY = first()
export const TAKEN = executed(READY, { op: 'take', call: 'c1' })
export const CONNECTED = executed(TAKEN, { op: 'answer', call: 'c1', answer: 'a1' })
export const ENDED = executed(TAKEN, { op: 'leave' })
export const STATES = { ready: READY, taken: TAKEN, connected: CONNECTED, ended: ENDED } as const
