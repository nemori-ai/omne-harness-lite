import {
  barred,
  dueAt,
  handoverOf,
  inHand,
  stepHandover,
  type Handover,
  type HandoverEvent,
} from '../src/index.ts'

/** The lock of one thing under a lock on all of them: neither takes the other off, and no work outlives either. */
let state: Handover = { ...handoverOf(), returnAfterMs: 1 }
let [own, all] = [false, false]
let working = false
let bad = false

const step = (event: HandoverEvent) => {
  const next = stepHandover(state, event).state
  if (working && !inHand(next, 0)) working = false
  if (working && barred(next)) bad = true
  // What works now began at this turn; work of an earlier one is over already.
  state = { ...next, turn: working ? 0 : 1, owed: null, interrupted: false, notBefore: 0 }
}
export const doBegin = () => {
  if (barred(state) || working) return
  state = { ...state, turn: 0 }
  working = true
}
export const doLock = () => {
  step({ kind: 'lock', now: 0 })
  own = true
}
export const doUnlock = () => {
  step({ kind: 'unlock', now: 0 })
  own = false
}
export const doOuter = (locked: 0 | 1) => {
  step({ kind: 'outer', locked: locked === 1, now: 0 })
  all = locked === 1
}
export const doTake = () => {
  step({ kind: 'take', returnAfterMs: 1, now: 0 })
  own = false
}
export const doGiveBack = () => {
  const was = state.hold.holder
  step({ kind: 'give-back', did: 'done', now: 0 })
  if (was === 'person') own = false
}
export const doDue = () => step({ kind: 'due', now: 9 })

export const invNoWorkBehindALock = () => !bad && (!working || !barred(state))
export const invEachLockIsItsOwn = () => state.hold.locked === own && state.outer === all
export const invTimeStandsStill = () => !(own || all) || dueAt(state) === null
