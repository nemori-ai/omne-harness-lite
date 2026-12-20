import { Handover } from '../src/engine/handover.ts'

const handover = new Handover()
let driveClosed = false
let askedAfterClose = false
let pendingAfterClose = false

export const driveClosesHandover = () => {
  if (driveClosed) return
  driveClosed = true
  handover.close({ failure: { kind: 'stale-advance' } } as never)
}

export const lateQuiesceAsks = () => {
  if (!driveClosed || askedAfterClose) return
  askedAfterClose = true
  void handover.ask('quiesce', { operation: 'op1' as never, reason: 'r' as never }, () => {})
  if (handover.pending !== null) pendingAfterClose = true
}

export const invNoPendingAskAfterClose = () => !pendingAfterClose
