import {
  LOCKS_START,
  mayServe,
  stepLocks,
  type LockEffect,
  type LockEvent,
  type LockState,
} from '../src/locks.ts'

type Lock = 'l1' | 'l2'
const ALL: readonly Lock[] = ['l1', 'l2']
let state: LockState = LOCKS_START
/** The disk of the holder, that of the helper, and what the helper stops for while it lives. */
let disk: readonly Lock[] = []
let box: readonly Lock[] = []
let marks: readonly Lock[] = []
let alive = false
/** A start was asked for, and what came of it is not said yet. */
let starting = false
let writing: readonly Lock[] = []
let erasing: readonly Lock[] = []
/** What the person was told: it is on; and what they took off, and heard that it is off. */
let on: readonly Lock[] = []
let off: readonly Lock[] = []
/** What they asked to have taken off, whether they heard of it or not. */
let unwanted: readonly Lock[] = []
let serves = false
let bad = ''
let steps = 0
let falls = 0
let late = 0

const without = (all: readonly Lock[], lock: Lock) => all.filter(each => each !== lock)
const adding = (all: readonly Lock[], lock: Lock) => [...without(all, lock), lock]
function world(effect: LockEffect) {
  if (effect.do === 'cut') return void (serves = false)
  if (effect.do === 'start-helper') return void (starting = true)
  const lock = effect.lock as Lock
  if (effect.do === 'write') writing = adding(writing, lock)
  if (effect.do === 'erase') erasing = adding(erasing, lock)
  if (effect.do === 'mark') {
    if (serves) bad = 'work went to the helper before the locks'
    marks = adding(marks, lock)
  }
  if (effect.do === 'unbox') box = without(box, lock)
  if (effect.do === 'clear') {
    marks = without(marks, lock)
    box = without(box, lock)
  }
  if (effect.do === 'lifted') {
    on = without(on, lock)
    off = adding(off, lock)
  }
}
function apply(event: LockEvent) {
  const next = stepLocks(state, event)
  state = next.state
  next.effects.forEach(world)
}
const take = () => {
  if (steps >= 10) return false
  steps += 1
  return true
}

export const doRead = () => {
  if (!state.read && take()) apply({ kind: 'read', locks: disk, boxed: box.length > 0 })
}
export const doHelperComes = () => {
  if (alive || !take()) return
  alive = true
  starting = false
  marks = box
  apply({ kind: 'helper-here', boxed: box })
}
/** Said late: one may have come by then, started for another reason. */
export const doStartFails = () => {
  if (!state.read || late >= 1 || !(starting || alive) || !take()) return
  late += 1
  starting = false
  apply({ kind: 'not-started' })
}
/** From the menu bar: on its own disk first, then it stops, then the person is told, and then the holder. */
export const doPress = (lock: Lock) => {
  if (!alive || on.includes(lock) || off.includes(lock) || !take()) return
  box = adding(box, lock)
  marks = adding(marks, lock)
  on = adding(on, lock)
  apply({ kind: 'pressed', lock })
}
export const doStands = (lock: Lock) => {
  if (alive && state.locks[lock]?.mark === 'sent' && take()) apply({ kind: 'stands', lock })
}
/** `unsaid`: it was made, and the answer to it was lost. */
export const doWriteSettles = (lock: Lock, how: 'well' | 'not' | 'unsaid') => {
  if (!writing.includes(lock) || !take()) return
  writing = without(writing, lock)
  if (how !== 'not') disk = adding(disk, lock)
  apply({ kind: how === 'well' ? 'written' : 'not-written', lock })
}
export const doLift = () => {
  if (on.length === 0 || !take()) return
  unwanted = on
  apply({ kind: 'lift', locks: on })
}
export const doCleared = (lock: Lock) => {
  if (alive && state.locks[lock]?.mark === 'clearing' && take()) apply({ kind: 'cleared', lock })
}
export const doEraseSettles = (lock: Lock, how: 'well' | 'not' | 'unsaid') => {
  if (!erasing.includes(lock) || !take()) return
  erasing = without(erasing, lock)
  if (how !== 'not') disk = without(disk, lock)
  apply({ kind: how === 'well' ? 'erased' : 'not-erased', lock })
}
export const doHelperFalls = () => {
  if (!alive || falls >= 1 || !take()) return
  falls += 1
  alive = starting = false
  marks = []
  serves = false
  apply({ kind: 'helper-lost', boxed: box.length > 0 })
}
export const doAnotherTakesOver = () => {
  if (falls >= 1 || !take()) return
  falls += 1
  alive = starting = false
  marks = []
  serves = false
  writing = []
  erasing = []
  state = LOCKS_START
}
export const doServe = () => {
  if (alive && mayServe(state) === 'yes' && take()) serves = true
}

/** One they asked to have taken off stands as long as any disk has it; once none has, it is off as they wanted, though the
 * answer that says so may have been lost with whoever kept it. */
const standing = () =>
  on.filter(lock => !unwanted.includes(lock) || disk.includes(lock) || box.includes(lock))

export const invLocksGoFirst = () => bad === ''
export const invNoWorkWhileALockIsOn = () => !serves || standing().length === 0
export const invALockThatIsOnIsOnADisk = () =>
  standing().every(lock => disk.includes(lock) || box.includes(lock))
export const invOneTakenOffNeverComesBack = () =>
  off.every(lock => ![...disk, ...box, ...marks, ...Object.keys(state.locks)].includes(lock))
export const invTheHelperStopsForEveryLockItWasGiven = () =>
  !alive ||
  !state.read ||
  ALL.every(lock => {
    const known = state.locks[lock]
    return known === undefined || known.going || marks.includes(lock)
  })
export const invThereIsAlwaysAMenuToTakeItOffFrom = () =>
  !state.read || standing().length === 0 || (alive ? state.helper === 'here' : starting)
