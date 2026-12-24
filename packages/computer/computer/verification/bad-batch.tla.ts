import { batchOf, stepBatch, type BatchEvent, type BatchState, type StepEnd } from '../src/batch.ts'

// A step whose answer was lost with the helper is said not to have been done.
const careless = (state: BatchState, event: BatchEvent) =>
  event.kind === 'lost' && state.asked
    ? stepBatch({ ...state, asked: false }, event)
    : stepBatch(state, event)

const typing = { onUnseen: true, unseenIsFine: true }
let state: BatchState = batchOf([typing, typing])
let asked: number[] = []
let ended: readonly StepEnd[] | undefined

function apply(event: BatchEvent) {
  const next = careless(state, event)
  state = next.state
  for (const effect of next.effects) {
    if (effect.do === 'ask') asked = [...asked, effect.step]
    if (effect.do === 'end') ended = effect.ends
  }
}
export const doBegin = () => apply({ kind: 'begin' })
export const doDone = () => apply({ kind: 'answered', step: state.ends.length, outcome: 'done' })
export const doLost = () => apply({ kind: 'lost' })

export const invNegativeControlDetectsAKeySentAndSaidNotToBe = () =>
  ended === undefined || ended.every((end, at) => (end === 'not-done') === !asked.includes(at))
