import { LINE_START, stepLine, type LineEvent, type LineState } from '../src/line-state.ts'

// As it was: a question whose time is over takes the helper with it, and so every other question.
const hasty = (state: LineState, event: LineEvent) =>
  event.kind === 'late' ? stepLine(state, { kind: 'end' }) : stepLine(state, event)

let state: LineState = LINE_START
let bad = false
let steps = 0

const take = () => {
  if (steps >= 3) return false
  steps += 1
  return true
}

export const doAsk = () => {
  if (take()) state = hasty(state, { kind: 'ask' }).state
}
export const doLate = () => {
  if (!state.open.includes(1) || !take()) return
  const next = hasty(state, { kind: 'late', ask: 1 })
  state = next.state
  if (next.effects.some(effect => effect.do === 'cut' && effect.lost.length > 1)) bad = true
}

export const invNegativeControlDetectsAQuestionThatTakesOthersWithIt = () => !bad
