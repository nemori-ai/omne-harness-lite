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

  it('a meter that reads nothing makes no span at all', () => {
    const { spans } = over(NO_SPANS, [
      { local: null, remote: null },
      { local: null, remote: null },
    ] as never)
    expect(spans.spans).toEqual([])
  })
})
