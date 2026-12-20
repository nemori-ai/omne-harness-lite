import {
  boot,
  crash,
  ground,
  resume,
  settle,
  sweep,
  unwant,
  want,
  type Floor,
} from '../src/floor.ts'

const LIMIT = 2
let floor: Floor = ground
let strikesClearedWhileHeldWithoutResume = false
let steps = 0

const update = (next: Floor, isResume = false) => {
  const wasHeld = floor.strikes >= LIMIT
  floor = next
  if (wasHeld && !isResume && floor.strikes < LIMIT) strikesClearedWhileHeldWithoutResume = true
}

export const doBoot = () => {
  if (steps >= 7) return
  const r = boot(floor)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doSweep = () => {
  if (steps >= 7) return
  const r = sweep(floor, LIMIT)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doSettle = () => {
  if (steps >= 7) return
  const r = settle(floor, LIMIT)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doCrash = () => {
  if (steps >= 7) return
  const r = crash(floor)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doWant = (fiber: 'f1' | 'f2') => {
  if (steps >= 7) return
  const r = want(floor, fiber)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doUnwant = (fiber: 'f1' | 'f2') => {
  if (steps >= 7) return
  const r = unwant(floor, fiber)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor)
  }
}

export const doResume = () => {
  if (steps >= 7) return
  const r = resume(floor, LIMIT)
  if (r.kind === 'moved') {
    steps += 1
    update(r.floor, true)
  }
}

export const invCircuitBreakerNotBypassedWithoutResume = () => !strikesClearedWhileHeldWithoutResume
