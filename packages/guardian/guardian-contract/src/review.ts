import type { Basis, Conclusion, Risk } from './judging.ts'

/** Why nobody looked. None of them lets anything through. */
export type NotReviewed =
  | 'time-ran-out'
  | 'answer-not-readable'
  | 'words-not-readable'
  | 'reviews-not-readable'
  | 'no-route'
  | 'paused'
  | 'reviewer-gone'

/** Why it goes to a person without a model being asked. */
export type Unasked = 'script-not-read' | 'raised-again' | 'held-often'

export type Outcome =
  | Readonly<{ kind: 'judged'; risk: Risk; basis: Basis; conclusion: Conclusion }>
  | Readonly<{ kind: 'unasked'; why: Unasked }>
  | Readonly<{ kind: 'not-reviewed'; why: NotReviewed }>

/** `attempt`: which offer of the one call is out. Another is made only once the last ended and nobody answered. */
export type Review =
  | Readonly<{ state: 'reviewing'; attempt: number; until: number }>
  | Readonly<{ state: 'concluded'; outcome: Outcome }>

export type ReviewEvent =
  | Readonly<{ kind: 'raised'; until: number; settled?: Outcome }>
  | Readonly<{ kind: 'answered'; outcome: Outcome }>
  | Readonly<{ kind: 'silent'; now: number }>
  | Readonly<{ kind: 'time-up' }>
  /** `until`: the time the server was away is not time somebody looked, so it has its whole time again. */
  | Readonly<{ kind: 'restarted'; until: number }>

/** Carried out in the order given: what is not kept yet is not acted on. */
export type ReviewEffect =
  | Readonly<{ kind: 'keep' }>
  | Readonly<{ kind: 'offer'; attempt: number }>
  | Readonly<{ kind: 'wake' }>

export type ReviewStep = Readonly<{ next: Review | null; effects: readonly ReviewEffect[] }>

const KEEP = { kind: 'keep' } as const
const WAKE = { kind: 'wake' } as const
const concluded = (outcome: Outcome, ...effects: readonly ReviewEffect[]): ReviewStep => ({
  next: { state: 'concluded', outcome },
  effects: [KEEP, ...effects],
})
const reviewing = (attempt: number, until: number): ReviewStep => ({
  next: { state: 'reviewing', attempt, until },
  effects: [KEEP, { kind: 'offer', attempt }],
})
const TIME_RAN_OUT: Outcome = { kind: 'not-reviewed', why: 'time-ran-out' }
const NOBODY_ANSWERS: Outcome = { kind: 'not-reviewed', why: 'no-route' }

/** What one review does next, whatever happens to it. Pure: whoever keeps it carries the effects out. */
export function reviewStep(known: Review | null, event: ReviewEvent, attempts: number): ReviewStep {
  const same: ReviewStep = { next: known, effects: [] }
  if (known === null) {
    if (event.kind !== 'raised') return same
    return event.settled === undefined ? reviewing(1, event.until) : concluded(event.settled)
  }
  if (known.state === 'concluded') return same
  switch (event.kind) {
    case 'raised':
      return same
    case 'answered':
      return concluded(event.outcome, WAKE)
    case 'silent':
      if (event.now >= known.until) return same
      return known.attempt < attempts
        ? reviewing(known.attempt + 1, known.until)
        : concluded(NOBODY_ANSWERS, WAKE)
    case 'time-up':
      return concluded(TIME_RAN_OUT, WAKE)
    case 'restarted':
      return reviewing(known.attempt, event.until)
  }
}
