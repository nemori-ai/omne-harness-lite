import { describe, expect, it } from 'vitest'
import { SPEAKING_HOLD_MS, SPEAKING_LEVEL } from '../src/model/level.ts'
import { heard, NO_SPANS, SPANS_KEPT, type Spans } from '../src/model/speech.ts'

const LOUD = SPEAKING_LEVEL * 2
const QUIET = SPEAKING_LEVEL / 2

const person = (level: number) => ({ local: level, remote: 0 })

/** Feeds one level every 50 ms from the given moment; answers where the spans stand. */
function over(held: Spans, levels: readonly { local: number; remote: number }[], from = 1000) {
  let spans = held
  let now = from
  for (const level of levels) {
    spans = heard(spans, level, now)
    now += 50
  }
  return { spans, now }
}

describe('a span of speech', () => {
  it('starts at the first loud sample of a side, and is still going while that side is loud', () => {
    const { spans } = over(NO_SPANS, [person(QUIET), person(LOUD), person(LOUD)])
    expect(spans.spans).toEqual([{ side: 'person', from: 1050, to: null }])
  })

  it('ends at the last loud sample, once that side has been quiet for the hold', () => {
    const quietSamples = Array.from({ length: Math.ceil(SPEAKING_HOLD_MS / 50) + 1 }, () =>
      person(QUIET),
    )
    const { spans } = over(NO_SPANS, [person(LOUD), person(LOUD), ...quietSamples])
    expect(spans.spans).toEqual([{ side: 'person', from: 1000, to: 1050 }])
  })

  it('a gap shorter than the hold does not break one turn into two spans', () => {
    const { spans } = over(NO_SPANS, [
      person(LOUD),
      person(QUIET),
      person(QUIET),
      person(LOUD),
      person(LOUD),
    ])
    expect(spans.spans).toEqual([{ side: 'person', from: 1000, to: null }])
  })

  it('the two sides keep their own spans, and both may be going at once', () => {
    const { spans } = over(NO_SPANS, [
      person(LOUD),
      { local: LOUD, remote: LOUD },
      { local: QUIET, remote: LOUD },
    ])
    expect(spans.spans).toEqual([
      { side: 'agent', from: 1050, to: null },
      { side: 'person', from: 1000, to: null },
    ])
  })

  it('the newest span comes first, and only the last few are kept', () => {
    let spans = NO_SPANS
    let now = 1000
    for (let turn = 0; turn < SPANS_KEPT + 5; turn += 1) {
      spans = heard(spans, person(LOUD), now)
      now += 50
      // Quiet for longer than the hold, so this turn's span ends before the next one starts.
      for (let step = 0; step < Math.ceil(SPEAKING_HOLD_MS / 50) + 1; step += 1) {
        spans = heard(spans, person(QUIET), now)
        now += 50
      }
    }
    expect(spans.spans).toHaveLength(SPANS_KEPT)
    expect(spans.spans[0]!.from).toBeGreaterThan(spans.spans[1]!.from)
    for (const span of spans.spans) expect(span.to).not.toBeNull()
  })

  it('a span exactly at the speaking level counts; one below it does not', () => {
    expect(over(NO_SPANS, [person(SPEAKING_LEVEL)]).spans.spans).toHaveLength(1)
    expect(over(NO_SPANS, [person(SPEAKING_LEVEL - 0.0001)]).spans.spans).toEqual([])
  })

  it('the hold is counted from the last loud sample: quiet for exactly the hold is still the same turn', () => {
    const started = heard(NO_SPANS, person(LOUD), 1000)
    const atTheHold = heard(started, person(QUIET), 1000 + SPEAKING_HOLD_MS)
    expect(atTheHold.spans).toEqual([{ side: 'person', from: 1000, to: null }])
    const past = heard(atTheHold, person(QUIET), 1000 + SPEAKING_HOLD_MS + 1)
    expect(past.spans).toEqual([{ side: 'person', from: 1000, to: 1000 }])
  })

  it('one side ending its span leaves the other side going, and spans that ended keep their own ends', () => {
    const first = over(NO_SPANS, [person(LOUD)], 1000)
    const ended = heard(first.spans, person(QUIET), 1000 + SPEAKING_HOLD_MS + 1)
    const both = heard(ended, { local: LOUD, remote: LOUD }, 5000)
    const personStops = heard(both, { local: QUIET, remote: LOUD }, 5000 + SPEAKING_HOLD_MS + 1)
    expect(personStops.spans).toEqual([
      { side: 'agent', from: 5000, to: null },
      { side: 'person', from: 5000, to: 5000 },
      { side: 'person', from: 1000, to: 1000 },
    ])
  })

  it('while nobody speaks and no span is going, a sample changes nothing: the spans are the very same list', () => {
    expect(NO_SPANS).toEqual({ spans: [], loudAt: { person: null, agent: null } })
    const silent = heard(NO_SPANS, person(QUIET), 1000)
    expect(silent).toEqual({ spans: [], loudAt: { person: null, agent: null } })
    expect(silent.spans).toBe(NO_SPANS.spans)
    const ended = heard(heard(NO_SPANS, person(LOUD), 1000), person(QUIET), 1001 + SPEAKING_HOLD_MS)
    const later = heard(ended, person(QUIET), 9000)
    expect(later.spans).toBe(ended.spans)
  })

  it('a meter that reads nothing makes no span at all', () => {
    const { spans } = over(NO_SPANS, [
      { local: null, remote: null },
      { local: null, remote: null },
    ] as never)
    expect(spans.spans).toEqual([])
  })
})
