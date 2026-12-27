import { Handover } from '../src/engine/handover.ts'

/** A quiesce asks for the execution while the session cancels it: the cancel takes the grant back in one commit and may land at any wait of the drive. What is left is the end of the record, which the drive may or may not come to write. */
const handover = new Handover()
type Drive = 'works' | 'read' | 'refused' | 'finishing' | 'rests' | 'gone'
let cancelled = false
let ended = false
let drive: Drive = 'works'
let asked = 0
/** What the quiesce was told: that the record ends, so that it waits for the drive to leave, or that nothing is handed over. */
let told: 'nothing' | 'handed over' | 'it ends' | 'not handed over' = 'nothing'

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
  if (drive !== 'gone') cancelled = true
}
export const doDriveReads = () => {
  if (drive === 'works' && handover.pending !== null) drive = 'read'
}
export const doDriveHandsOver = () => {
  if (drive !== 'read') return
  if (cancelled) drive = 'refused'
  else {
    answer('handed over', { ok: {} } as never)
    drive = 'gone'
  }
}
/** It was refused: where that is for a cancel, the end is written first, and the quiesce is kept waiting only as long as that gets on. */
export const doDriveReadsAgain = () => {
  if (drive === 'refused') drive = 'finishing'
}
export const doDriveWritesTheEnd = () => {
  if (drive !== 'finishing') return
  ended = true
  told = 'it ends'
  handover.close(refusal('terminal'))
  drive = 'gone'
}
/** Such as where a Model cannot say whether it took the call: the record cannot end now. */
export const doDriveGetsNoFurther = () => {
  if (drive !== 'finishing') return
  answer('not handed over', refusal('stale-advance'))
  drive = 'rests'
}

export const invToldOfAnEndOnlyWhereItCame = () =>
  told !== 'it ends' || ended || drive === 'finishing'
export const invNobodyWaitsForADriveAtRest = () =>
  (drive !== 'rests' && drive !== 'gone') || handover.pending === null
export const invRefusedOnlyWhereItCannotEnd = () => told !== 'not handed over' || !ended
