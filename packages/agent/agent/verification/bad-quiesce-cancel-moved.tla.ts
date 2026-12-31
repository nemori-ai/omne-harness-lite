import { Handover } from '../src/engine/handover.ts'

/** A quiesce asks for the execution while the session cancels it, or ends the run without one: either takes the grant back in one commit and may land at any wait of the drive. After a cancel the end of the record is left, which the drive may or may not come to write; otherwise nothing it writes is taken any more. */
const handover = new Handover()
type Drive = 'works' | 'read' | 'refused' | 'finishing' | 'rests' | 'gone'
let cancelled = false
let endedByTheSession = false
let ended = false
let drive: Drive = 'works'
let asked = 0
let moves = 0
/** The end could not be written, whatever the record. */
let stuck = false
/** What the quiesce was told: that the record ends, so that it waits for the drive to leave, or that nothing is handed over. */
let told: 'nothing' | 'handed over' | 'it ends' | 'it leaves' | 'not handed over' = 'nothing'

const refusal = (kind: string) => ({ failure: { kind } }) as never
const answer = (what: typeof told, value: never) => {
  if (handover.pending !== null) handover.answer(handover.pending, value)
  told = what
}

export const doQuiesceAsks = () => {
  if (asked === 2 || drive === 'gone' || handover.pending !== null || told === 'it ends') return
  asked += 1
  told = 'nothing'
  void handover.ask('quiesce', { operation: 'op' as never, reason: 'r' as never }, () => {})
  if (drive === 'rests') drive = 'works'
}
export const doSessionCancels = () => {
  if (drive !== 'gone' && !endedByTheSession) cancelled = true
}
/** Such as a unit that is paused: the run ends in the session, and the record stays open. */
export const doSessionEndsTheRun = () => {
  if (drive !== 'gone' && !cancelled) endedByTheSession = true
}
export const doDriveReads = () => {
  if (drive === 'works' && handover.pending !== null) drive = 'read'
}
export const doDriveHandsOver = () => {
  if (drive !== 'read') return
  if (cancelled || endedByTheSession) drive = 'refused'
  else {
    answer('handed over', { ok: {} } as never)
    drive = 'gone'
  }
}
/** It was refused: where that is for a cancel, the end is written first, and the quiesce is kept waiting only as long as that gets on. */
export const doDriveReadsAgain = () => {
  if (drive !== 'refused') return
  if (cancelled) drive = 'finishing'
  else {
    answer('it leaves', refusal('stale-advance'))
    drive = 'gone'
  }
}
export const doDriveWritesTheEnd = () => {
  if (drive !== 'finishing') return
  ended = true
  told = 'it ends'
  handover.close(refusal('terminal'))
  drive = 'gone'
}
/** The fault: refused over a record another writer has moved, the drive rests, as if the end could not be written. */
export const doTheRecordMovesFirst = () => {
  if (drive !== 'finishing' || moves === 2) return
  moves += 1
  answer('not handed over', refusal('stale-advance'))
  drive = 'rests'
}
/** Such as where a Model cannot say whether it took the call: the record cannot end now. */
export const doDriveGetsNoFurther = () => {
  if (drive !== 'finishing') return
  stuck = true
  answer('not handed over', refusal('stale-advance'))
  drive = 'rests'
}

export const invToldOfAnEndOnlyWhereItCame = () =>
  told !== 'it ends' || ended || drive === 'finishing'
export const invNobodyWaitsForADriveAtRest = () =>
  (drive !== 'rests' && drive !== 'gone') || handover.pending === null
export const invRefusedOnlyWhereItCannotEnd = () =>
  told !== 'not handed over' || (cancelled && !ended && stuck)
export const invLeavesOnlyWhereNothingIsOwed = () => told !== 'it leaves' || !cancelled
