import type { InputId } from '@omne-harness/session-contract'
import {
  BEGUN,
  afterHandoffStep,
  nextHandoffStep,
  type HandoffProgress,
  type HandoffStepEnd,
} from '../src/handoff-steps.ts'

const INPUTS = ['a', 'b'] as unknown as readonly InputId[]
const work = { forwarded: INPUTS, outcome: 'completed' } as const

// A drive that gives up: after two attempts it takes the step as done.
const impatient = (progress: HandoffProgress, end: HandoffStepEnd): HandoffStepEnd =>
  end.kind === 'later' && progress.tries >= 1 ? { kind: 'done' } : end

let taken: readonly InputId[] = []
let settled = false
let progress: HandoffProgress = BEGUN

function make(end: HandoffStepEnd) {
  if (settled || progress.tries > 2) return
  const next = nextHandoffStep(work, progress)
  if (next.do === 'forward' && end.kind === 'done') taken = [...taken, next.input]
  if (next.do === 'settle' && end.kind === 'done') settled = true
  progress = afterHandoffStep(progress, next, impatient(progress, end))
}
export const doDone = () => make({ kind: 'done' })
export const doNotNow = () => make({ kind: 'later' })

export const invNegativeControlDetectsAnInputNobodyTook = () =>
  !settled || INPUTS.every(input => taken.includes(input))
