import {
  barred,
  handoverOf,
  stepHandover,
  type Handover,
  type HandoverEvent,
} from '../src/index.ts'

/** Asks only who has it now, not whether it left in between: work that was cut off goes on once it is back. */
let state: Handover = handoverOf()
let working = false
let cut = false
let bad = false

const step = (event: HandoverEvent) => {
  const was = barred(state)
  state = { ...stepHandover(state, event).state, turn: 0, owed: null }
  if (working && !was && barred(state)) cut = true
}
export const doBegin = () => {
  if (working) return
  working = true
  cut = false
}
export const doWrite = () => {
  if (working && !barred(state) && cut) bad = true
}
export const doTake = () => {
  step({ kind: 'take', returnAfterMs: null, now: 0 })
}
export const doGiveBack = () => {
  step({ kind: 'give-back', did: 'done', now: 0 })
}

export const invNegativeControlDetectsCutWorkGoingOn = () => !bad
