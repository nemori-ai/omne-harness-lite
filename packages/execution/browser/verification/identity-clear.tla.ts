import { identityStart, stepIdentity, type IdentityState } from '../src/identity-epoch.ts'

/** One browser that has the login state, a keep that may refuse to clear, and work that runs one after another.
 * Versions stand for what somebody signed in with: a higher one is newer, 0 is signed out. */
type Work = Readonly<{ do: 'load' | 'clear' | 'export'; epoch: number }>

let state: IdentityState<'d'> = {
  ...identityStart<'d'>(),
  driver: 'd',
  loaded: 'ready',
  inPlace: true,
}
let live = 1
let kept = 1
let signed = 1
let queue: readonly Work[] = []
let exporting: Readonly<{ epoch: number; read: number }> | null = null
let clears = 0
let rolledBack = false

/** Only in a page of it: the host closes them all when it forgets the identity. */
export const doSignIn = () => {
  if (signed >= 3 || !state.inPlace) return
  signed += 1
  live = signed
  state = stepIdentity(state, { kind: 'changed', driver: 'd' }).state
}

export const doReady = () => {
  const { state: next, effect } = stepIdentity(state, { kind: 'ready', driver: 'd' })
  state = next
  if (effect.do === 'load') queue = [...queue, { do: 'load', epoch: effect.epoch }]
}

export const doKeep = () => {
  if (queue.some(each => each.do === 'export')) return
  queue = [...queue, { do: 'export', epoch: state.epoch }]
}

export const doClear = () => {
  if (clears >= 2) return
  clears += 1
  state = stepIdentity(state, { kind: 'clear' }).state
  queue = [...queue, { do: 'clear', epoch: state.epoch }]
}

export const doWork = (cleared: 0 | 1) => {
  const [work, ...rest] = queue
  if (work === undefined || exporting !== null) return
  queue = rest
  if (work.do === 'export') {
    const { state: next, effect } = stepIdentity(state, { kind: 'keep' })
    state = next
    if (effect.do === 'export') exporting = { epoch: effect.epoch, read: live }
    return
  }
  if (work.do === 'load') {
    const current = state.epoch === work.epoch
    if (current && !state.inPlace) {
      if (kept < live) rolledBack = true
      live = kept
    }
    state = stepIdentity(state, {
      kind: 'loaded',
      epoch: work.epoch,
      driver: 'd',
      ok: current,
    }).state
    return
  }
  if (cleared === 0) return
  kept = 0
  live = 0
  state = stepIdentity(state, { kind: 'cleared' }).state
}

/** What was read is written unless the identity went to another generation in between. */
export const doExported = (written: 0 | 1) => {
  if (exporting === null) return
  const { epoch, read } = exporting
  exporting = null
  if (state.epoch === epoch && written === 1) kept = read
  else state = stepIdentity(state, { kind: 'not-kept', driver: 'd' }).state
}

/** Bringing the kept login state in never takes a newer one out. */
export const invNeverRolledBack = () => !rolledBack
/** With nothing under way and nothing marked to be written, what is kept is what is signed in. */
export const invNothingUnwrittenForgotten = () =>
  queue.length > 0 || exporting !== null || state.dirty || kept === live
