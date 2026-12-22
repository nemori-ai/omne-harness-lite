import { identityStart, stepIdentity, type IdentityState } from '../src/identity-epoch.ts'

// The step with the generation check taken out of a finished load: a load begun before a clear brings back
// the identity the clear removed.
let state: IdentityState<'d1'> = identityStart()
let first: number | undefined
let bad = false
let steps = 0

const take = () => {
  if (steps >= 4) return false
  steps += 1
  return true
}

export const doReady = () => {
  if (!take()) return
  const { state: after, effect } = stepIdentity(state, { kind: 'ready', driver: 'd1' })
  state = after
  if (effect.do === 'load') first ??= effect.epoch
}

export const doClear = () => {
  if (take()) state = stepIdentity(state, { kind: 'clear' }).state
}

export const doOldLoadArrives = () => {
  if (first === undefined || !take()) return
  const before = state
  state = stepIdentity(state, { kind: 'loaded', epoch: state.epoch, driver: 'd1', ok: true }).state
  if (first !== before.epoch && state.loaded === 'ready') bad = true
  first = undefined
}

export const invNegativeControlDetectsALoadWithoutItsGeneration = () => !bad
