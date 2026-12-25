import {
  stepTurn,
  TURN_START,
  TURNS_WAITING,
  type TurnEvent,
  type TurnState,
} from '../src/app-turn.ts'

type Scope = 'a' | 'b'
const MOST = 4
let state: TurnState = TURN_START
let came = 0
/** By batch: how often it was told that it may start or that it may not. */
let told: number[] = []
let heldUp: number[] = []
/** A key went to the application of which nobody knows yet that it was taken. */
let keyOut = false
let bad = false
let steps = 0

function apply(event: TurnEvent) {
  const next = stepTurn(state, event)
  state = next.state
  for (const effect of next.effects) {
    told = [...told, effect.batch]
    if (effect.do === 'start' && (keyOut || state.by?.batch !== effect.batch)) bad = true
    if (effect.do === 'start' && state.dialog !== null && state.dialog !== state.by?.scope)
      bad = true
  }
}
const take = () => {
  if (steps >= 7) return false
  steps += 1
  return true
}

export const doCome = (scope: Scope, waitsElsewhere: boolean) => {
  if (came >= MOST || !take()) return
  came += 1
  if (waitsElsewhere) heldUp = [...heldUp, came]
  apply({ kind: 'come', turn: { batch: came, scope }, heldUp: waitsElsewhere })
}
export const doWaitedLong = (batch: 1 | 2 | 3 | 4) => {
  if (batch <= came && take()) apply({ kind: 'waited-long', batch })
}
export const doOver = (dialog: boolean, keysTaken: boolean) => {
  if (state.by === null || !take()) return
  keyOut = !keysTaken
  apply({ kind: 'over', batch: state.by.batch, dialog, keysTaken })
}
export const doOverOfOneThatIsLongGone = () => {
  if (state.by !== null && state.by.batch > 1 && take())
    apply({ kind: 'over', batch: 1, dialog: false, keysTaken: true })
}
export const doUp = () => {
  if (state.at === 'taken' || !take()) return
  keyOut = false
  apply({ kind: 'up' })
}
export const doStuck = () => {
  if (state.at === 'free' || !take()) return
  keyOut = true
  apply({ kind: 'stuck' })
}
export const doGone = (scope: Scope) => {
  if (take()) apply({ kind: 'gone', scope })
}
export const doDialogClosed = () => {
  if (state.dialog !== null && take()) apply({ kind: 'dialog-closed' })
}

export const invOnlyOneHasTheKeysAndNeverBehindTheDialogOfAnother = () => !bad
export const invEveryoneIsToldOnceOrWaits = () => {
  for (let batch = 1; batch <= came; batch += 1) {
    const waits = state.waiting.some(turn => turn.batch === batch)
    if (told.filter(each => each === batch).length !== (waits ? 0 : 1)) return false
  }
  return true
}
export const invNobodyWaitsForAFreeApplication = () =>
  state.waiting.length === 0 || state.at === 'taken' || state.at === 'draining'
export const invNobodyWaitsWithADialogElsewhereOrBehindOne = () =>
  state.waiting.every(
    ({ batch, scope }) =>
      !heldUp.includes(batch) && (state.dialog === null || state.dialog === scope),
  )
export const invTheLineIsShort = () => state.waiting.length <= TURNS_WAITING
export const invTheOneWhoHasItIsKnown = () => (state.at === 'taken') === (state.by !== null)
