import {
  PROCESS_START,
  stepPhase,
  type ProcessEvent,
  type ProcessState,
} from '../src/process-phase.ts'

// The step with the check of a given-up start taken out: a tripped tenant comes up again.
const unguarded = (state: ProcessState, event: ProcessEvent) =>
  event.kind === 'started' && event.ok && state.phase === 'starting'
    ? stepPhase({ ...state, aborted: false }, event)
    : stepPhase(state, event)

let state: ProcessState = PROCESS_START
let leasing = false
let starting = false
let bad = false
let steps = 0

function apply(event: ProcessEvent) {
  const before = state
  const next = unguarded(state, event)
  state = next.state
  if (before.tripped && before.phase !== 'up' && state.phase === 'up') bad = true
  if (next.effect.do === 'lease') leasing = true
  if (next.effect.do === 'start') starting = true
}

const take = () => {
  if (steps >= 4) return false
  steps += 1
  return true
}

export const doEnsure = () => {
  if (take()) apply({ kind: 'ensure' })
}

export const doLeased = () => {
  if (!leasing || !take()) return
  leasing = false
  apply({ kind: 'leased', answer: 'held' })
}

export const doStarted = () => {
  if (!starting || !take()) return
  starting = false
  apply({ kind: 'started', ok: true })
}

export const doTrip = () => {
  if (take()) apply({ kind: 'trip' })
}

export const invNegativeControlDetectsAnUnguardedStart = () => !bad
