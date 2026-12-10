import { readFileSync } from 'node:fs'
import { decodeModelOperationId } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import {
  SEGMENT_GAP_MS,
  SEGMENT_MAX_CHARS,
  SEGMENT_QUIET_MS,
  transcriptSegments,
  type LiveTimer,
} from '../src/live/segments.ts'
import { factsOf } from '../src/live/wire.ts'

type Who = 'caller' | 'model'
const ACCOUNTING = { place: 'live.test.invalid', costUnit: 'USD' } as const

function clock() {
  let now = 0
  let made = 0
  const due = new Map<number, Readonly<{ at: number; fire: () => void }>>()
  const timer: LiveTimer = (ms, fire) => {
    made += 1
    const id = made
    due.set(id, { at: now + ms, fire })
    return () => due.delete(id)
  }
  const advance = (to: number) => {
    for (;;) {
      const [first] = [...due].filter(([, d]) => d.at <= to).sort(([, a], [, b]) => a.at - b.at)
      if (first === undefined) break
      due.delete(first[0])
      now = first[1].at
      first[1].fire()
    }
    now = Math.max(now, to)
  }
  return { timer, advance, pending: () => due.size }
}

function segmenter() {
  const time = clock()
  const out: LiveFact[] = []
  const segments = transcriptSegments({ emit: fact => void out.push(fact), timer: time.timer })
  return { ...segments, ...time, out }
}

const said = (who: Who, startMs: number, endMs: number, text: string): LiveFact => ({
  kind: 'event',
  event: { t: 'transcript', who, startMs, endMs, text },
})
const DELEGATION: LiveFact = { kind: 'event', event: { t: 'delegation', id: 'd1', offsetMs: 900 } }
const decoded = decodeModelOperationId('mop_seg_1')
if (!('ok' in decoded)) throw new Error('operation id')
const COMMAND: LiveFact = { kind: 'command', id: decoded.ok, outcome: 'accepted' }
const MEDIA: LiveFact = { kind: 'media', frame: { modality: 'voice', bytes: new Uint8Array([1]) } }
const ACCOUNT = factsOf({ type: 'session.closed', usage: { seconds: 3 } }, ACCOUNTING)[0]!

describe('the deltas of a transcript joined into segments', () => {
  it.each(['.', '?', '!', '。', '？', '！', '…'])(
    'gives a segment out when it ends with %s, trailing blanks aside',
    mark => {
      const s = segmenter()
      s.take(said('caller', 0, 200, ' Hello'))
      expect(s.out).toEqual([])
      s.take(said('caller', 200, 400, ` there${mark} `))
      expect(s.out).toEqual([said('caller', 0, 400, `Hello there${mark}`)])
      expect(s.pending()).toBe(0)
    },
  )

  it('gives the open segment out when the same side starts again more than the gap later', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, 'one'))
    s.take(said('caller', 200 + SEGMENT_GAP_MS, 1900, ' two'))
    expect(s.out).toEqual([])
    s.take(said('caller', 1900 + SEGMENT_GAP_MS + 1, 3600, ' three'))
    expect(s.out).toEqual([said('caller', 0, 1900, 'one two')])
    s.end()
    expect(s.out.slice(1)).toEqual([said('caller', 3401, 3600, 'three')])
  })

  it('gives a segment out once its side was quiet for the quiet time, counted from its last delta', () => {
    const s = segmenter()
    s.take(said('model', 0, 200, 'Sure'))
    s.advance(1000)
    s.take(said('model', 200, 400, ' thing'))
    s.advance(1000 + SEGMENT_QUIET_MS - 1)
    expect(s.out).toEqual([])
    s.advance(1000 + SEGMENT_QUIET_MS)
    expect(s.out).toEqual([said('model', 0, 400, 'Sure thing')])
    expect(s.pending()).toBe(0)
  })

  it.each([
    ['a delegation', DELEGATION],
    ['falling asleep', { kind: 'event', event: { t: 'asleep', on: true } } as LiveFact],
    ['waking', { kind: 'event', event: { t: 'asleep', on: false } } as LiveFact],
    ['the close', { kind: 'closed' } as LiveFact],
  ])('gives out both open segments, earliest first, before %s', (_name, fact) => {
    const s = segmenter()
    s.take(said('model', 300, 500, 'On it'))
    s.take(said('caller', 0, 200, 'Book a table'))
    s.take(fact)
    expect(s.out).toEqual([
      said('caller', 0, 200, 'Book a table'),
      said('model', 300, 500, 'On it'),
      fact,
    ])
    expect(s.pending()).toBe(0)
  })

  it('lets the outcome of a command, a decided event, the usage and the voice pass without giving a segment out', () => {
    const s = segmenter()
    const decided: LiveFact = {
      kind: 'event',
      event: {
        t: 'decided',
        id: decoded.ok,
        tag: 'silence',
        answers: { closes: { type: 'noul', noul: 0.92 } },
        startMs: 0,
        endMs: 200,
      },
    }
    s.take(said('caller', 0, 200, 'Book'))
    for (const fact of [COMMAND, decided, ACCOUNT, MEDIA]) s.take(fact)
    expect(s.out).toEqual([COMMAND, decided, ACCOUNT, MEDIA])
    s.take(said('caller', 200, 400, ' it.'))
    expect(s.out.at(-1)).toEqual(said('caller', 0, 400, 'Book it.'))
  })

  it('keeps a segment open when a mark is inside it and not at its end', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, 'Version 3.'))
    expect(s.out).toEqual([said('caller', 0, 200, 'Version 3.')])
    const t = segmenter()
    t.take(said('caller', 0, 200, 'Version 3.5'))
    t.take(said('caller', 200, 400, ' is out'))
    expect(t.out).toEqual([])
    t.take(said('caller', 400, 600, ' now.'))
    expect(t.out).toEqual([said('caller', 0, 600, 'Version 3.5 is out now.')])
  })

  it('gives a segment out when its text reaches the length limit', () => {
    const s = segmenter()
    const half = 'ab'.repeat(SEGMENT_MAX_CHARS / 4)
    s.take(said('caller', 0, 200, half))
    s.take(said('caller', 200, 400, `${half.slice(1)}`))
    expect(s.out).toEqual([])
    s.take(said('caller', 400, 600, 'c'))
    expect(s.out).toEqual([said('caller', 0, 600, `${half}${half.slice(1)}c`)])
  })

  it('gives out no segment that is blank', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, ' '))
    s.take(said('caller', 200, 400, '  '))
    s.take(DELEGATION)
    s.take(said('model', 0, 200, ' '))
    s.advance(SEGMENT_QUIET_MS)
    s.take(said('model', 300, 400, ' .'))
    expect(s.out).toEqual([DELEGATION, said('model', 300, 400, '.')])
  })

  it('keeps a segment for each side when the two sides interleave', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, 'I want'))
    s.take(said('model', 100, 300, 'Sure'))
    s.take(said('caller', 200, 400, ' a train.'))
    s.take(said('model', 300, 500, ' thing.'))
    expect(s.out).toEqual([
      said('caller', 0, 400, 'I want a train.'),
      said('model', 100, 500, 'Sure thing.'),
    ])
  })

  it('holds a whole segment back while the other side has an open one that began earlier, and gives them out in the order they began', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, 'What is'))
    s.take(said('caller', 200, 400, ' the word'))
    s.take(said('model', 600, 900, ' It is butterscotch.'))
    s.take(said('model', 900, 1100, ' Anything else?'))
    expect(s.out).toEqual([])
    s.advance(SEGMENT_QUIET_MS)
    expect(s.out).toEqual([
      said('caller', 0, 400, 'What is the word'),
      said('model', 600, 900, 'It is butterscotch.'),
      said('model', 900, 1100, 'Anything else?'),
    ])
    expect(s.pending()).toBe(0)
  })

  it('gives held segments out before a fact that keeps its order', () => {
    const s = segmenter()
    s.take(said('caller', 0, 200, 'Please read it'))
    s.take(said('model', 300, 500, ' On it.'))
    s.take(DELEGATION)
    expect(s.out).toEqual([
      said('caller', 0, 200, 'Please read it'),
      said('model', 300, 500, 'On it.'),
      DELEGATION,
    ])
  })

  it('gives a whole segment out at once when the open one of the other side began later', () => {
    const s = segmenter()
    s.take(said('model', 0, 200, 'Sure'))
    s.take(said('caller', 100, 300, 'and also'))
    s.take(said('model', 200, 400, ' thing.'))
    expect(s.out).toEqual([said('model', 0, 400, 'Sure thing.')])
    expect(s.pending()).toBe(1)
  })

  it('gives out what is open at the end, and leaves no timer behind', () => {
    const s = segmenter()
    s.take(said('model', 0, 200, 'Bye'))
    s.take(said('caller', 100, 200, 'See'))
    s.end()
    expect(s.out).toEqual([said('model', 0, 200, 'Bye'), said('caller', 100, 200, 'See')])
    expect(s.pending()).toBe(0)
  })
})

/** Whether the segments are the source in order, with only blanks between and around them. */
function covers(source: string, segments: readonly string[]): boolean {
  let at = 0
  for (const segment of segments) {
    while (at < source.length && /\s/u.test(source[at]!)) at += 1
    if (!source.startsWith(segment, at)) return false
    at += segment.length
  }
  return source.slice(at).trim() === ''
}

describe('segments of any run of deltas', () => {
  it('lose and repeat no text of a side, run forward, and leave nothing open at the end', () => {
    let seed = 2086
    const next = (below: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
      return (seed >>> 8) % below
    }
    const words = [' a', 'b', ' ', '  ', '.', '?', '你', '。', ' x.', '…', 'y'.repeat(250), '\n']
    const distinct = new Set<string>()
    for (let run = 0; run < 400; run += 1) {
      const s = segmenter()
      const source = { caller: '', model: '' }
      const ends = { caller: 0, model: 0 }
      const steps: unknown[] = []
      let wall = 0
      for (let step = next(30); step > 0; step -= 1) {
        wall += next(4) === 0 ? 2000 : next(400)
        s.advance(wall)
        if (next(8) === 0) {
          const other = [DELEGATION, COMMAND, MEDIA, { kind: 'closed' } as LiveFact][next(4)]!
          steps.push(other.kind)
          s.take(other)
          continue
        }
        const who: Who = next(2) === 0 ? 'caller' : 'model'
        const startMs = ends[who] + (next(5) === 0 ? 2000 : next(300))
        const endMs = startMs + next(300)
        const text = words[next(words.length)]!
        ends[who] = endMs
        source[who] += text
        steps.push([who, startMs, endMs, text, wall])
        s.take(said(who, startMs, endMs, text))
      }
      s.end()
      distinct.add(JSON.stringify(steps))
      const events = s.out.flatMap(fact => (fact.kind === 'event' ? [fact.event] : []))
      for (const who of ['caller', 'model'] as const) {
        const texts = events.flatMap(e => (e.t === 'transcript' && e.who === who ? [e] : []))
        expect(
          covers(
            source[who].trim(),
            texts.map(e => e.text),
          ),
        ).toBe(true)
        expect(
          texts.every(e => e.startMs <= e.endMs && e.text.trim() === e.text && e.text !== ''),
        ).toBe(true)
      }
      expect(s.pending()).toBe(0)
    }
    console.log(`segment runs: ${String(distinct.size)} distinct inputs`)
    expect(distinct.size).toBeGreaterThan(300)
  })
})

describe('the transcript of a real call (probe 301, call 2) joined into segments', () => {
  it('makes one segment of what the caller said, and one of each sentence of the model', () => {
    const url = new URL('fixtures/live/probe-301-transcripts.jsonl', import.meta.url)
    const lines = readFileSync(url, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as Readonly<{ t: number; ev: unknown }>)
    const s = segmenter()
    for (const { t, ev } of lines) {
      s.advance(t)
      for (const fact of factsOf(ev, ACCOUNTING)) s.take(fact)
    }
    s.advance(lines.at(-1)!.t + SEGMENT_QUIET_MS)
    s.end()
    expect(s.out).toEqual([
      said('model', 600, 800, 'Hi.'),
      said('caller', 1000, 3600, 'Hello, can [clear throat ]please say yes'),
      said('model', 3200, 3400, 'Yes.'),
    ])
  })
})
