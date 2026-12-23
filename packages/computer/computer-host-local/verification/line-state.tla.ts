import { LINE_START, stepLine, type LineEvent, type LineState } from '../src/line-state.ts'

const MOST = 5
let state: LineState = LINE_START
/** By question: how often its caller was told something. The probe has no caller. */
let told: number[] = []
let probes: number[] = []
/** What the world did: the line was closed from outside, or the probe had no answer. */
let mayBeCut = false
let bad = false
let steps = 0

function apply(event: LineEvent) {
  const before = state
  const next = stepLine(state, event)
  state = next.state
  for (const effect of next.effects) {
    if (effect.do === 'probe') probes = [...probes, effect.ask]
    if (effect.do === 'answer' || effect.do === 'late') told = [...told, effect.ask]
    if (effect.do === 'cut') {
      told = [...told, ...effect.lost]
      if (!mayBeCut) bad = true
    }
  }
  if (before.gone && !state.gone) bad = true
}

const take = () => {
  if (steps >= 8) return false
  steps += 1
  return true
}

export const doAsk = () => {
  if (state.asked < MOST && take()) apply({ kind: 'ask' })
}
export const doHeard = (ask: 1 | 2 | 3 | 4 | 5) => {
  if (ask <= state.asked && !state.gone && take()) apply({ kind: 'heard', ask })
}
export const doLate = (ask: 1 | 2 | 3 | 4 | 5) => {
  if (ask > state.asked || !take()) return
  if (state.probe === ask) mayBeCut = true
  apply({ kind: 'late', ask })
}
export const doEnd = () => {
  if (!take()) return
  mayBeCut = true
  apply({ kind: 'end' })
}

export const invTheHelperIsLetGoOnlyWhenItIsNotThere = () => !bad

export const invEveryQuestionIsToldOnceAndNoneIsForgotten = () => {
  for (let ask = 1; ask <= state.asked; ask += 1) {
    const times = told.filter(each => each === ask).length
    const waits = state.open.includes(ask) || probes.includes(ask)
    if (times !== (waits ? 0 : 1)) return false
  }
  return true
}

export const invNobodyWaitsForAHelperThatIsGone = () =>
  !state.gone || (state.open.length === 0 && state.probe === null)
