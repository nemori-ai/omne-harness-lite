import { identityStart, stepIdentity, type IdentityState } from '../src/identity-epoch.ts'
import { fillMissing, storageKeyOf } from '../src/storage.ts'

type Driver = 'd1' | 'd2'
type Origin = 'a' | 'b'

let state: IdentityState<Driver> = identityStart()
let kept: Record<string, string> = {}
let live: Record<string, string> = {}
let seeded: Record<string, string> = {}
let bad = false
let steps = 0

const take = () => {
  if (steps >= 4) return false
  steps += 1
  return true
}

function apply(
  event: Parameters<typeof stepIdentity<Driver>>[1],
): ReturnType<typeof stepIdentity<Driver>> {
  const result = stepIdentity(state, event)
  state = result.state
  return result
}

export const doReady = (driver: Driver) => {
  if (!take()) return
  const result = apply({ kind: 'ready', driver })
  if (result.effect.do === 'load') {
    live = {}
    seeded = {}
  }
}

export const doSeed = (origin: Origin, pageValue: 'page' | 'other') => {
  if (!take()) return
  const existing = origin === 'a' ? { k: pageValue } : {}
  const before = existing.k
  const merged = fillMissing(existing, { k: 'seed' })
  if (Object.hasOwn(existing, 'k') && merged.k !== before) bad = true
  seeded = { ...seeded, [origin]: merged.k ?? '' }
}

export const doWrite = (identity: 'tenant' | 'session', origin: Origin, value: 'v1' | 'v2') => {
  if (!take()) return
  if (identity === 'session') return
  live = { ...live, [origin]: value }
  apply({ kind: 'changed', driver: state.driver as Driver })
}

export const doKeep = (stale: 0 | 1) => {
  if (!take()) return
  const result = apply({ kind: 'keep' })
  if (result.effect.do !== 'export') return
  if (stale === 1) return
  const epoch = result.effect.epoch
  const driver = result.effect.driver
  if (state.epoch !== epoch || state.driver !== driver) return
  for (const [origin, value] of Object.entries(live))
    if (kept[origin] !== value) kept[origin] = value
  if (Object.keys(live).length === 0) kept = {}
}

export const doClear = () => {
  if (!take()) return
  apply({ kind: 'clear' })
  kept = {}
  live = {}
}

export const invStorageSnapshot = () =>
  !bad &&
  Object.values(kept).every(value => typeof value === 'string') &&
  storageKeyOf(kept) === storageKeyOf({ ...kept }) &&
  Object.keys(kept).every(origin => origin === 'a' || origin === 'b')
