import { LOCKS_START, stepLocks, type LockEvent, type LockState } from '../src/locks.ts'

// The lock is off for the person as soon as the helper let go of it, before the disk has it.
const early = (state: LockState, event: LockEvent) => {
  const next = stepLocks(state, event)
  return event.kind === 'cleared'
    ? { ...next, effects: [...next.effects, { do: 'lifted', lock: event.lock } as const] }
    : next
}
let state: LockState = LOCKS_START
let disk: readonly string[] = []
let box = false
let off = false
let pressed = false
let steps = 0
const apply = (event: LockEvent) => {
  const next = early(state, event)
  state = next.state
  for (const effect of next.effects) {
    if (effect.do === 'unbox' || effect.do === 'clear') box = false
    if (effect.do === 'lifted') off = true
  }
}
const take = () => (steps += 1) <= 9

export const doRead = () => {
  if (!state.read && take()) apply({ kind: 'read', locks: disk, boxed: box })
}
export const doHelperComes = () => {
  if (state.read && state.helper !== 'here' && take())
    apply({ kind: 'helper-here', boxed: box ? ['l1'] : [] })
}
export const doPress = () => {
  if (state.helper !== 'here' || pressed || !take()) return
  pressed = box = true
  apply({ kind: 'pressed', lock: 'l1' })
}
export const doWritten = () => {
  if (state.locks['l1']?.account !== 'writing' || !take()) return
  disk = ['l1']
  apply({ kind: 'written', lock: 'l1' })
}
export const doLift = () => {
  if (take()) apply({ kind: 'lift', locks: ['l1'] })
}
export const doCleared = () => {
  if (state.locks['l1']?.mark === 'clearing' && take()) apply({ kind: 'cleared', lock: 'l1' })
}

export const invNegativeControlDetectsALockSaidToBeOffThatComesBack = () =>
  !off || disk.length === 0
