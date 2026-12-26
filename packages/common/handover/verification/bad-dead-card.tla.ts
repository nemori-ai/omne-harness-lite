import { AGENT_HOLD, handoverOf, stepHandover, type Handover } from '../src/index.ts'

/** A dead card takes it back from whoever it was given to, also when they are at it. */
let state: Handover = handoverOf()
let pressed = false

export const doAsk = () => {
  if (state.hold.holder === 'person') return
  state = {
    ...stepHandover(state, { kind: 'ask', token: 'c', returnAfterMs: null, now: 0 }).state,
    turn: 0,
  }
}
export const doTake = () => {
  const { state: next } = stepHandover(state, { kind: 'take', returnAfterMs: null, now: 0 })
  state = { ...next, turn: 0, owed: null }
  pressed = true
}
export const doWakeDead = () => {
  if (state.hold.holder === 'person' && state.hold.why === 'card')
    state = { ...state, hold: AGENT_HOLD }
}

export const invNegativeControlDetectsWhatWasTakenFromThePerson = () =>
  !pressed || state.hold.holder === 'person'
