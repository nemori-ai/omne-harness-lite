import type { Conclusion } from '../src/judging.ts'
import {
  reviewStep,
  type Outcome,
  type Review,
  type ReviewEffect,
  type ReviewEvent,
} from '../src/review.ts'

// ActionReview, driven through the step a review takes: two raisings of one act, a person who speaks once, one crash
// between any two effects, and a model that answers, or ends a try without a word.
const RAISINGS = 2
const SAID = 1
const ATTEMPTS = 2
type Name = string
const passed: Outcome = { kind: 'judged', risk: 'low', basis: 'explicit', conclusion: 'pass' }
const of = (conclusion: Conclusion): Outcome => ({ ...passed, conclusion }) as Outcome

let raising = 1
let said = 0
let kept: Record<Name, Review> = {}
/** Of the model: which try of a review is out, and whether somebody answered one. */
let out: Record<Name, number> = {}
let answered: Record<Name, 'pass' | 'hold'> = {}
let heldAt: number[] = []
let act: 'judging' | 'waiting' | 'released' | 'refused' = 'judging'
let crashed = false
let faults: string[] = []
const fault = (what: string) => {
  if (!faults.includes(what)) faults = [...faults, what]
}
const nameOf = (which: number, when: number): Name => `${which}/${when}`
// The rule broken here: a review stands whatever the person said since.
const here = () => nameOf(raising, kept[nameOf(raising, 0)] === undefined ? said : 0)

/** How many effects of a step are carried out before a crash loses the rest; 9: none is lost. */
type Carried = 0 | 1 | 9
const mayCrash = (carried: Carried) => carried === 9 || !crashed
function crash() {
  crashed = true
  if (act === 'waiting') act = 'judging'
}
function carry(name: Name, next: Review | null, effect: ReviewEffect) {
  if (effect.kind === 'keep' && next !== null) kept = { ...kept, [name]: next }
  if (effect.kind === 'offer') {
    if (kept[name]?.state !== 'reviewing') fault('a model is asked before it is written down')
    if (answered[name] !== undefined && (out[name] ?? 0) < effect.attempt)
      fault('a model that answered is asked again')
    if ((out[name] ?? 0) < effect.attempt) out = { ...out, [name]: effect.attempt }
  }
  if (effect.kind === 'wake' && act === 'waiting' && name === here()) act = 'judging'
}
function take(name: Name, event: ReviewEvent, carried: Carried) {
  const { next, effects } = reviewStep(kept[name] ?? null, event, ATTEMPTS)
  for (const effect of effects.slice(0, carried)) carry(name, next, effect)
  if (carried !== 9) crash()
}

export const doRaises = (carried: 1 | 9) => {
  if (act !== 'judging' || !mayCrash(carried)) return
  const known = kept[here()]
  if (known?.state === 'concluded') {
    const { outcome } = known
    if (outcome.kind === 'judged' && outcome.conclusion === 'pass') {
      if (answered[nameOf(raising, said)] !== 'pass')
        fault('let through by no answer about this raising and these words')
      act = 'released'
    } else {
      if (outcome.kind !== 'not-reviewed') heldAt = [...new Set([...heldAt, said])]
      act = 'refused'
    }
    return
  }
  const settled: Outcome | undefined = heldAt.includes(said)
    ? { kind: 'unasked', why: 'raised-again' }
    : undefined
  if (carried === 9) act = 'waiting'
  const event = { kind: 'raised', until: 1, ...(settled === undefined ? {} : { settled }) } as const
  take(here(), event, carried)
  if (kept[here()]?.state === 'concluded' && act === 'waiting') act = 'judging'
}
export const doModel = (isFirst: boolean, how: 'pass' | 'hold' | 'silent', carried: Carried) => {
  const name = isFirst ? nameOf(1, 0) : here()
  // Of a review nobody waits for any more, only an answer that lets through could still do harm.
  if (name !== here() && how !== 'pass') return
  const known = kept[name]
  if (!mayCrash(carried) || out[name] === undefined || known?.state !== 'reviewing') return
  if (how === 'silent') {
    if (answered[name] !== undefined || out[name] !== known.attempt) return
    return take(name, { kind: 'silent', now: 0 }, carried)
  }
  // An answer that was lost with a crash is the same when it is read again.
  const said = answered[name] ?? how
  answered = { ...answered, [name]: said }
  take(name, { kind: 'answered', outcome: of(said) }, carried)
}
export const doTimeUp = (carried: 1 | 9) => {
  if (mayCrash(carried) && kept[here()] !== undefined) take(here(), { kind: 'time-up' }, carried)
}
export const doPersonSpeaks = () => {
  if (said >= SAID) return
  said += 1
  if (act === 'waiting') act = 'judging'
}
export const doRaisedAgain = () => {
  if (raising >= RAISINGS || (act !== 'released' && act !== 'refused')) return
  raising += 1
  act = 'judging'
}
export const doCrash = () => {
  if (!crashed) crash()
}
/** After a crash every review that is out is found again by the call it already has. */
export const doFindsAgain = () => {
  if (crashed && kept[here()]?.state === 'reviewing')
    take(here(), { kind: 'restarted', until: 1 }, 9)
}

export const invNothingWentWrong = () => faults.length === 0
export const invWhatWasHeldIsNotAskedAgain = () =>
  Object.entries(kept).every(([name, review]) => {
    const [which, when] = name.split('/').map(Number)
    const before = kept[nameOf(which! - 1, when!)]
    const isHeld =
      before?.state === 'concluded' &&
      before.outcome.kind === 'judged' &&
      before.outcome.conclusion !== 'pass'
    return !isHeld || review.state === 'concluded'
  })
export const invSomebodyWakesWhoWaits = () => {
  if (act !== 'waiting') return true
  return kept[here()]?.state === 'reviewing'
}
