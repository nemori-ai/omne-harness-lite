import type { InputId, UndeliveredInput } from '@omne-harness/session-contract'
import {
  BEGUN,
  afterHandoffStep,
  nextHandoffStep,
  type HandoffProgress,
  type HandoffStep,
  type HandoffStepEnd,
} from '../src/handoff-steps.ts'

const INPUTS = ['a', 'b'] as unknown as readonly InputId[]

/** What is durable: how the Run ended, the successor, what it took, and the settlement. */
let ended = false
let there = false
let taken: readonly InputId[] = []
let settled: readonly UndeliveredInput[] | null = null
/** Refused once is refused for good: that is what the reading of an answer promises. */
let refused: readonly InputId[] = []
/** What the process has: it is lost when the process goes down. */
let progress: HandoffProgress = BEGUN
let early = false
let steps = 0

const work = () => ({ forwarded: INPUTS, ...(ended ? { outcome: 'completed' as const } : {}) })
const step = (): HandoffStep => nextHandoffStep(work(), progress)

function make(end: HandoffStepEnd, commits: boolean) {
  if (settled !== null || steps >= 9) return
  const next = step()
  if (next.do === 'wait-for-end') return
  if (next.do === 'forward') {
    if (end.kind === 'undelivered' && taken.includes(next.input)) return
    if (end.kind === 'undelivered') refused = [...new Set([...refused, next.input])]
    else if (commits && refused.includes(next.input)) return
  } else if (end.kind === 'undelivered') return
  steps += 1
  if (!ended || (next.do !== 'create' && !there)) early = true
  if (commits && next.do === 'create') there = true
  if (commits && next.do === 'forward' && !taken.includes(next.input))
    taken = [...taken, next.input]
  if (next.do === 'settle' && end.kind === 'done') settled = next.undelivered
  progress = afterHandoffStep(progress, next, end)
}

export const doEndOfRun = () => {
  ended = true
}
export const doDone = () => make({ kind: 'done' }, true)
export const doLostAnswer = () => make({ kind: 'later' }, true)
export const doNotNow = () => make({ kind: 'later' }, false)
export const doRefused = () => make({ kind: 'undelivered', reason: 'archived' }, false)
export const doCrash = () => {
  progress = BEGUN
}

export const invNothingBeforeTheRunEndsOrTheSuccessorIsThere = () => !early
export const invAStepIsLeftUntilItIsSettled = () =>
  settled !== null || !ended || step().do !== 'wait-for-end'
export const invSettledWithEveryInputTakenOrOnRecord = () =>
  settled === null ||
  INPUTS.every(input => taken.includes(input) || settled!.some(lost => lost.input === input))
export const invTakenInTheirOrder = () =>
  taken.every((input, at) => at === 0 || INPUTS.indexOf(taken[at - 1]!) < INPUTS.indexOf(input))
