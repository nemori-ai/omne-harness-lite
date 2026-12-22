import {
  PROCESS_START,
  stepPhase,
  type ProcessEffect,
  type ProcessEvent,
  type ProcessState,
} from '../src/process-phase.ts'

// The world the shell runs effects in: the seat lease, the programs alive, what is under way.
let state: ProcessState = PROCESS_START
let leaseHeld = false
let leasing = false
let starting = false
let stoppingStarted = false
let releasing = false
let drivers = 0
let bad = false
let steps = 0

function apply(event: ProcessEvent): ProcessEffect {
  const before = state
  const next = stepPhase(state, event)
  state = next.state
  if (before.tripped && before.phase !== 'up' && state.phase === 'up') bad = true
  const effect = next.effect
  if (effect.do === 'lease') leasing = true
  if (effect.do === 'start') starting = true
  if (effect.do === 'release' || effect.do === 'end') releasing = true
  if (effect.do === 'stop-started') stoppingStarted = true
  return effect
}

const take = () => {
  if (steps >= 9) return false
  steps += 1
  return true
}

export const doEnsure = () => {
  if (take()) apply({ kind: 'ensure' })
}

export const doLeased = (answer: 'held' | 'full') => {
  if (!leasing || !take()) return
  leasing = false
  if (answer === 'held') leaseHeld = true
  apply({ kind: 'leased', answer })
}

export const doStarted = (ok: 0 | 1) => {
  if (!starting || !take()) return
  starting = false
  if (ok === 1) drivers += 1
  apply({ kind: 'started', ok: ok === 1 })
}

export const doStartedStops = () => {
  if (!stoppingStarted || !take()) return
  stoppingStarted = false
  drivers -= 1
  apply({ kind: 'start-stopped' })
}

export const doReleased = () => {
  if (!releasing || !take()) return
  releasing = false
  leaseHeld = false
  apply({ kind: 'released' })
}

export const doDriverEnds = () => {
  if (state.phase !== 'up' || drivers === 0 || !take()) return
  drivers -= 1
  apply({ kind: 'gone' })
}

export const doTrip = () => {
  if (take()) apply({ kind: 'trip' })
}

export const doStop = () => {
  if (take()) apply({ kind: 'stop' })
}

export const doIdle = (quiet: 0 | 1) => {
  if (take()) apply({ kind: 'idle', generation: state.generation, quiet: quiet === 1 })
}

export const invAtMostOneProgramAndItHoldsTheSeat = () =>
  !bad &&
  drivers <= 1 &&
  (drivers === 0 || leaseHeld) &&
  (state.phase !== 'up' || drivers === 1) &&
  (state.phase !== 'none' || !leaseHeld)
