import { AGENT_HOLD, handoverOf, stepHandover, type Handover } from '../src/index.ts'

/** The agent wakes and takes the lock off with its card: what the person shut right after giving it back is open. */
let state: Handover = handoverOf()
let shut = false

export const doAsk = () => {
  if (state.hold.holder === 'person') return
  state = {
    ...stepHandover(state, { kind: 'ask', token: 'c', returnAfterMs: null, now: 0 }).state,
    turn: 0,
  }
}
export const doLock = () => {
  state = { ...stepHandover(state, { kind: 'lock', now: 0 }).state, turn: 0, owed: null }
  shut = true
}
export const doWake = () => {
  if (state.hold.holder === 'person') state = { ...state, hold: AGENT_HOLD }
}

export const invNegativeControlDetectsALockTheAgentTookOff = () => !shut || state.hold.locked
