import {
  batchOf,
  stepBatch,
  type BatchEvent,
  type BatchState,
  type Cut,
  type Ending,
  type Outcome,
  type StepEnd,
} from '../src/batch.ts'

const typing = { onUnseen: true, unseenIsFine: true }
const pressing = { onUnseen: false, unseenIsFine: false }
const aiming = { ...pressing, aims: true } as const
const moving = { ...typing, moves: true } as const
const looking = { onUnseen: true, unseenIsFine: true, looks: true } as const
const pointing = { ...typing, points: true, aims: true } as const
let state: BatchState = batchOf([
  typing,
  aiming,
  moving,
  aiming,
  pressing,
  looking,
  pointing,
  pressing,
])
/** What the helper was asked, step by step, and what it had said of it by then. */
let asked: number[] = []
let said: Outcome[] = []
let ended: { ends: readonly StepEnd[]; why: Ending }[] = []
let cutAt: number | null = null
let halted = 0
let touched = false
let bad = false
let steps = 0

function apply(event: BatchEvent) {
  const next = stepBatch(state, event)
  state = next.state
  for (const effect of next.effects) {
    if (effect.do === 'halt') halted += 1
    if (effect.do === 'end') ended = [...ended, { ends: effect.ends, why: effect.why }]
    if (effect.do !== 'ask') continue
    if (cutAt !== null || ended.length > 0 || effect.step !== asked.length) bad = true
    // Nobody saw that it was typed, or that the last was pressed; that the keyboard moved is no matter to what is aimed.
    if (said[effect.step - 1] === 'sent' && (effect.step === 1 || effect.step === 4)) bad = true
    // Where the pointer was put says nothing of what came before.
    if (effect.step === 7 && said[6] === 'sent' && said[5] === 'sent') bad = true
    asked = [...asked, effect.step]
  }
}
const take = () => {
  if (steps >= 12) return false
  steps += 1
  return true
}

export const doBegin = () => {
  if (take()) apply({ kind: 'begin' })
}
export const doAnswered = (step: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7, outcome: Outcome) => {
  if (!asked.includes(step) || !take()) return
  if (step === said.length) said = [...said, outcome]
  apply({ kind: 'answered', step, outcome })
}
export const doCut = (why: Cut) => {
  if (!take()) return
  if (cutAt === null && ended.length === 0) touched = why === 'seat'
  cutAt ??= asked.length
  apply({ kind: 'cut', why })
}
export const doLost = () => {
  if (!take()) return
  if (said.length < asked.length && ended.length === 0) said = [...said, 'unknown']
  apply({ kind: 'lost' })
}

export const invNothingIsAskedAfterTheCutOrOutOfTurn = () => !bad
export const invItEndsOnceAndThenForGood = () => ended.length === (state.over ? 1 : 0)
export const invWhatWasSentIsNeverSaidNotToBeDone = () =>
  ended.every(({ ends }) => ends.every((end, at) => (end === 'not-done') === !asked.includes(at)))
export const invEveryStepEndsAsTheHelperSaid = () =>
  ended.every(({ ends }) => said.every((outcome, at) => ends[at] === outcome))
export const invItSaysWhyItStopped = () =>
  ended.every(
    ({ ends, why }) =>
      why === 'seat' ||
      (why === null) ===
        !ends.some(end => end === 'not-done' || end === 'refused' || end === 'unknown'),
  )
export const invWhatItTookOfThePersonIsToldAlsoOfTheLastStep = () =>
  ended.every(({ why }) => (why === 'seat') === touched)
export const invTheHelperIsToldToStopOnceAtMost = () => halted <= 1
