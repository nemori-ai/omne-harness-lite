import { stepTurn, TURN_START, type TurnEvent, type TurnState } from '../src/app-turn.ts'

// The application is given away as soon as a batch is over, whether its last key was taken or not.
const hasty = (state: TurnState, event: TurnEvent) =>
  stepTurn(state, event.kind === 'over' ? { ...event, keysTaken: true } : event)

let state: TurnState = TURN_START
let came = 0
let keyOut = false
let bad = false

function apply(event: TurnEvent) {
  const next = hasty(state, event)
  state = next.state
  if (keyOut && next.effects.some(effect => effect.do === 'start')) bad = true
}
export const doCome = (scope: 'a' | 'b') => {
  if (came >= 2) return
  came += 1
  apply({ kind: 'come', turn: { batch: came, scope }, heldUp: false })
}
export const doOver = () => {
  if (state.by === null) return
  keyOut = true
  apply({ kind: 'over', batch: state.by.batch, dialog: false, keysTaken: false })
}

export const invNegativeControlDetectsAKeyThatGoesToTheWindowOfAnother = () => !bad
