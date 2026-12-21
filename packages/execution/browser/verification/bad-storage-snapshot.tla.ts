import { identityStart, stepIdentity, type IdentityState } from '../src/identity-epoch.ts'
import { storageKeyOf } from '../src/storage.ts'

type Driver = 'd1' | 'd2'

let state: IdentityState<Driver> = identityStart()
let kept: Record<string, string> = {}
let staleKept: Record<string, string> | null = null
let steps = 0

const take = () => {
  if (steps >= 4) return false
  steps += 1
  return true
}

export const doReady = (driver: Driver) => {
  if (!take()) return
  state = stepIdentity(state, { kind: 'ready', driver }).state
}

export const doWriteAndKeep = () => {
  if (!take()) return
  kept = { ...kept, a: 'v1' }
  state = stepIdentity(state, { kind: 'changed', driver: state.driver as Driver }).state
  state = stepIdentity(state, { kind: 'keep' }).state
  staleKept = { ...kept }
}

/** Without the epoch guard, a keep from the old driver overwrites the new driver's snapshot. */
export const doStaleKeep = () => {
  if (!take() || staleKept === null) return
  kept = { ...kept, a: 'stale' }
}

export const invNoStaleWrite = () =>
  Object.values(kept).every(value => value !== 'stale') &&
  storageKeyOf(kept) === storageKeyOf({ ...kept })
