import { UNWANTED, stepSide, type SideEvent, type SideState } from '../src/side-state.ts'

type Ver = 'v1' | 'v2'

let state: SideState = UNWANTED
const live: Record<Ver, boolean> = { v1: false, v2: false }
let selfUnloadViolated = false
let duplicateLoadViolated = false
let steps = 0

const apply = (event: SideEvent) => {
  if (steps >= 6) return
  steps += 1
  const before = state
  const res = stepSide(state, event)
  state = res.state
  for (const eff of res.effects) {
    if (eff.kind === 'load') {
      const v = eff.version as Ver
      if (live[v]) duplicateLoadViolated = true
    } else if (eff.kind === 'unload') {
      const v = eff.version as Ver
      live[v] = false
      if (state.kind === 'loaded' && state.version === v) selfUnloadViolated = true
    }
  }
  if (event.kind === 'done' && before.kind === 'loading') {
    const v = before.version as Ver
    if (!res.effects.some(e => e.kind === 'unload' && e.version === v)) live[v] = true
  }
}

export const doListed = (v: Ver) => apply({ kind: 'listed', version: v })
export const doUnlisted = () => apply({ kind: 'unlisted' })
export const doDone = () => {
  if (state.kind === 'loading') apply({ kind: 'done' })
}
export const doBroke = () => {
  if (state.kind === 'loading') apply({ kind: 'broke', reason: 'err' })
}
export const doStopped = (v: Ver) => apply({ kind: 'stopped', version: v, reason: 'crash' })

export const invNoSelfUnloadOrDuplicateLoad = () => !selfUnloadViolated && !duplicateLoadViolated
export const invOverDistinctFromLoadingVersion = () =>
  state.kind !== 'loading' || state.over !== state.version
export const invLoadedStateIsLive = () => state.kind !== 'loaded' || live[state.version as Ver]
