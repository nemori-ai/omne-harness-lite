import { describe, expect, it } from 'vitest'
import { reviewStep, type Outcome, type Review, type ReviewEvent } from '../src/index.ts'

const PASS: Outcome = { kind: 'judged', risk: 'low', basis: 'explicit', conclusion: 'pass' }
const AGAIN: Outcome = { kind: 'unasked', why: 'raised-again' }
const LATE: Outcome = { kind: 'not-reviewed', why: 'time-ran-out' }
const reviewing = (attempt: number, until: number): Review => ({
  state: 'reviewing',
  attempt,
  until,
})
const concluded = (outcome: Outcome): Review => ({ state: 'concluded', outcome })
const keep = { kind: 'keep' }
const wake = { kind: 'wake' }
const offer = (attempt: number) => ({ kind: 'offer', attempt })

const RAISED: ReviewEvent = { kind: 'raised', until: 100 }
const SETTLED: ReviewEvent = { kind: 'raised', until: 100, settled: AGAIN }
const ANSWERED: ReviewEvent = { kind: 'answered', outcome: PASS }
const SILENT: ReviewEvent = { kind: 'silent', now: 99 }
const TIME_UP: ReviewEvent = { kind: 'time-up' }
const RESTARTED: ReviewEvent = { kind: 'restarted', until: 300 }
const ALL = [RAISED, SETTLED, ANSWERED, SILENT, TIME_UP, RESTARTED]

describe('one review, by the table of the specification', () => {
  it('that nobody knows of begins only where it is raised, kept before it is offered', () => {
    expect(reviewStep(null, RAISED, 3)).toEqual({
      next: reviewing(1, 100),
      effects: [keep, offer(1)],
    })
    expect(reviewStep(null, SETTLED, 3)).toEqual({ next: concluded(AGAIN), effects: [keep] })
    for (const event of [ANSWERED, SILENT, TIME_UP, RESTARTED])
      expect(reviewStep(null, event, 3)).toEqual({ next: null, effects: [] })
  })

  it('that is out is offered once, however often it is raised, and is kept before whoever waits is woken', () => {
    const out = reviewing(1, 100)
    for (const event of [RAISED, SETTLED])
      expect(reviewStep(out, event, 3)).toEqual({ next: out, effects: [] })
    expect(reviewStep(out, ANSWERED, 3)).toEqual({ next: concluded(PASS), effects: [keep, wake] })
    expect(reviewStep(out, TIME_UP, 3)).toEqual({ next: concluded(LATE), effects: [keep, wake] })
  })

  it.each([
    ['is offered again where nobody answered', 1, 99, 2],
    ['is not offered again once its time is up', 1, 100, null],
    ['is left to its time once that is up, however often it was offered', 3, 100, null],
  ])('that is out %s', (_what, attempt, now, next) => {
    const out = reviewing(attempt, 100)
    expect(reviewStep(out, { kind: 'silent', now }, 3)).toEqual(
      next === null
        ? { next: out, effects: [] }
        : { next: reviewing(next, 100), effects: [keep, offer(next)] },
    )
  })

  it('that nobody answered as often as it may be offered is over: nobody will', () => {
    expect(reviewStep(reviewing(3, 100), SILENT, 3)).toEqual({
      next: concluded({ kind: 'not-reviewed', why: 'no-route' }),
      effects: [keep, wake],
    })
  })

  it('that was out when the server stopped is the same offer, with its whole time again', () => {
    expect(reviewStep(reviewing(2, 100), RESTARTED, 3)).toEqual({
      next: reviewing(2, 300),
      effects: [keep, offer(2)],
    })
  })

  it('that is concluded stays so, whatever comes', () => {
    const done = concluded(PASS)
    for (const event of ALL) expect(reviewStep(done, event, 3)).toEqual({ next: done, effects: [] })
  })
})
