import { UNWANTED, stepSide, type SideEvent, type SideState } from '../src/side-state.ts'

type Gen = 'v1' | 'v1+p' | 'v2'

const GENS: readonly Gen[] = ['v1', 'v1+p', 'v2']
const versionOf = (gen: Gen): string => (gen === 'v2' ? 'v2' : 'v1')
const presentOf = (gen: Gen): readonly string[] => (gen === 'v1+p' ? ['p'] : [])
const genOf = (version: string, present: readonly string[] | undefined): Gen =>
  version === 'v2' ? 'v2' : (present ?? []).length > 0 ? 'v1+p' : 'v1'

let state: SideState = UNWANTED
const live: Record<Gen, boolean> = { v1: false, 'v1+p': false, v2: false }
let selfUnloadViolated = false
let duplicateLoadViolated = false
let steps = 0

const apply = (event: SideEvent) => {
  if (steps >= 7) return
  steps += 1
  const before = state
  const res = stepSide(state, event)
  state = res.state
  for (const eff of res.effects) {
    const gen = genOf(eff.version, eff.present)
    if (eff.kind === 'load') {
      if (live[gen]) duplicateLoadViolated = true
    } else {
      live[gen] = false
      if (state.kind === 'loaded' && genOf(state.version, state.present) === gen)
        selfUnloadViolated = true
    }
  }
  if (event.kind === 'done' && before.kind === 'loading') {
    const gen = genOf(before.version, before.present)
    const unloaded = res.effects.some(
      e => e.kind === 'unload' && genOf(e.version, e.present) === gen,
    )
    if (!unloaded) live[gen] = true
  }
}

export const doListed = (g: Gen) =>
  apply({ kind: 'listed', version: versionOf(g), present: presentOf(g) })
export const doUnlisted = () => apply({ kind: 'unlisted' })
export const doDone = () => {
  if (state.kind === 'loading') apply({ kind: 'done' })
}
export const doBroke = () => {
  if (state.kind === 'loading') apply({ kind: 'broke', reason: 'err' })
}
export const doLacking = () => {
  if (state.kind === 'loading') apply({ kind: 'lacking', lacks: [{ kind: 'point', name: 'q' }] })
}
export const doLackingFile = () => {
  if (state.kind === 'loading') apply({ kind: 'lacking', lacks: [{ kind: 'file', name: 'a.js' }] })
}
export const doAppeared = () => {
  if (state.kind === 'waiting') apply({ kind: 'appeared' })
}
export const doStopped = (v: 'v1' | 'v2') => apply({ kind: 'stopped', version: v, reason: 'crash' })

export const invNoSelfUnloadOrDuplicateLoad = () => !selfUnloadViolated && !duplicateLoadViolated
export const invOverDistinctFromLoadingGeneration = () =>
  state.kind !== 'loading' ||
  state.over === undefined ||
  genOf(state.over, state.overPresent) !== genOf(state.version, state.present)
export const invLoadedStateIsLive = () =>
  state.kind !== 'loaded' || live[genOf(state.version, state.present)]
export const invOverIsLiveWhileLoading = () =>
  state.kind !== 'loading' || state.over === undefined || live[genOf(state.over, state.overPresent)]
export const invAtMostTwoLive = () => GENS.filter(gen => live[gen]).length <= 2
