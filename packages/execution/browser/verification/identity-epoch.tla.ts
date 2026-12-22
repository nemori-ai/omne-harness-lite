import {
  identityStart,
  isCurrent,
  stepIdentity,
  type IdentityEvent,
  type IdentityState,
} from '../src/identity-epoch.ts'

type Driver = 'd1' | 'd2'
type Pending = Readonly<{ epoch: number; driver: Driver }>

// Loads and exports under way arrive in any order, each tagged with the generation it began in.
let state: IdentityState<Driver> = identityStart()
let loads: readonly Pending[] = []
let exports: readonly Pending[] = []
let bad = false
let steps = 0

function apply(event: IdentityEvent<Driver>) {
  const before = state
  const { state: after, effect } = stepIdentity(state, event)
  state = after
  if (event.kind === 'loaded' && !isCurrent(before, event.epoch, event.driver) && after !== before)
    bad = true
  if (event.kind === 'ready' && before.driver === event.driver && before.loaded !== 'none')
    if (effect.do !== 'join' || after !== before) bad = true
  if (event.kind === 'ended' && (after.driver !== null || after.loaded !== 'none' || after.dirty))
    bad = true
  if (event.kind === 'ended' || event.kind === 'clear')
    if ([...loads, ...exports].some(each => isCurrent(after, each.epoch, each.driver))) bad = true
  if (effect.do === 'load') loads = [...loads, { epoch: effect.epoch, driver: effect.driver }]
  if (effect.do === 'export') exports = [...exports, { epoch: effect.epoch, driver: effect.driver }]
}

const take = () => {
  if (steps >= 7) return false
  steps += 1
  return true
}

export const doReady = (driver: Driver) => {
  if (take()) apply({ kind: 'ready', driver })
}

export const doLoaded = (which: 0 | 1, ok: 0 | 1) => {
  const pending = loads[which]
  if (pending === undefined || !take()) return
  loads = loads.filter((_, at) => at !== which)
  apply({ kind: 'loaded', epoch: pending.epoch, driver: pending.driver, ok: ok === 1 })
}

export const doChanged = (driver: Driver) => {
  if (take()) apply({ kind: 'changed', driver })
}

export const doKeep = () => {
  if (take()) apply({ kind: 'keep' })
}

export const doExported = (which: 0 | 1, failed: 0 | 1) => {
  const pending = exports[which]
  if (pending === undefined || !take()) return
  exports = exports.filter((_, at) => at !== which)
  if (failed === 1) apply({ kind: 'keep-failed', epoch: pending.epoch, driver: pending.driver })
}

export const doEnded = () => {
  if (take()) apply({ kind: 'ended' })
}

export const doClear = () => {
  if (take()) apply({ kind: 'clear' })
}

export const invOlderGenerationsChangeNothing = () =>
  !bad &&
  (state.loaded === 'none' || state.driver !== null) &&
  (!state.dirty || state.driver !== null)
