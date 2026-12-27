import { Handover } from '../src/engine/handover.ts'

/** A quiesce asks for the execution while the session cancels it: the cancel takes the grant back in one commit, and may land at any wait of the drive. */
const handover = new Handover()
type Drive = 'asked' | 'read' | 'refused' | 'answered' | 'closing' | 'closed'
let cancelled = false
let drive: Drive = 'asked'
let sawCancel = false
let refused = false

export const doQuiesceAsks = () => {
  if (drive !== 'asked' || handover.pending !== null) return
  void handover.ask('quiesce', { operation: 'op' as never, reason: 'r' as never }, () => {})
}
export const doSessionCancels = () => {
  if (drive !== 'closed') cancelled = true
}
export const doDriveReads = () => {
  if (drive !== 'asked' || handover.pending === null) return
  sawCancel = cancelled
  drive = 'read'
}
export const doDriveHandsOver = () => {
  if (drive !== 'read') return
  const answer = (cancelled ? { failure: { kind: 'stale-advance' } } : { ok: {} }) as never
  if (Handover.tookBack(answer)) {
    drive = 'refused'
    return
  }
  handover.answer(handover.pending!, answer)
  drive = 'answered'
}
export const doDriveReadsAgain = () => {
  if (drive !== 'refused') return
  // The fault: it goes by what it read before it was refused.
  const kind = sawCancel ? 'terminal' : 'stale-advance'
  handover.answer(handover.pending!, { failure: { kind } } as never)
  refused = !sawCancel
  drive = sawCancel ? 'closing' : 'answered'
}
export const doDriveEndsTheRecord = () => {
  if (drive === 'closing') drive = 'closed'
}
/** A quiesce is never left unresolved because the session was quicker: the drive writes the end, and it waits for that. */
export const invACancelLeavesNothingUnresolved = () => !refused
export const invEveryAskIsAnswered = () =>
  (drive !== 'answered' && drive !== 'closing' && drive !== 'closed') || handover.pending === null
