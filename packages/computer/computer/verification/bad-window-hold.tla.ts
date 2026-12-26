import { HOLD_START, mayAct, stepHold, type HoldEvent, type HoldState } from '../src/window-hold.ts'

// Keys go to a window as soon as it was given, whether the disk has it or not.
const hasty = (state: HoldState, scope: string) => {
  const may = mayAct(state, 'w', scope)
  return may === 'not-kept' ? 'yes' : may
}
let state: HoldState = HOLD_START
let disk: Record<string, string> = {}
let types: string | null = null
let steps = 0
const apply = (event: HoldEvent) => {
  state = stepHold(state, event).state
}
const take = () => (steps += 1) <= 8

export const doRead = () => {
  if (!state.read && take()) apply({ kind: 'read', rows: disk, now: 0 })
}
export const doOrphanGoes = () => {
  if (!state.orphan || !take()) return
  types = null
  apply({ kind: 'orphan-gone' })
}
export const doOpen = (scope: 'a' | 'b') => {
  if (take()) apply({ kind: 'open', window: 'w', scope, now: 0, pastTheLimit: false })
}
export const doLooked = () => {
  if (take()) apply({ kind: 'looked', window: 'w' })
}
export const doBegin = (scope: 'a' | 'b') => {
  if (types !== null || hasty(state, scope) !== 'yes' || !take()) return
  types = scope
  apply({ kind: 'begun', window: 'w' })
}
export const doWritten = () => {
  const wire = state.windows['w']?.wire
  if (!wire || !take()) return
  disk = wire.to === null ? {} : { w: wire.to }
  apply({ kind: 'written', window: 'w' })
}
export const doAnotherTakesOver = () => {
  if (take()) state = HOLD_START
}

export const invNegativeControlDetectsAWindowTakenFromOneWhoTypes = () =>
  types === null || !state.read || state.windows['w']?.owner === types
