import { readFileSync } from 'node:fs'
import type { LiveAsk, LiveEvent } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import {
  CALLER_MARKED_SILENCE_MS,
  CALLER_SILENCE_MS,
  SEGMENT_QUIET_MS,
  transcriptSegments,
  type LiveTimer,
} from '../src/live/segments.ts'
import { deltaIdOf, directSession, factsOf, startMessage } from '../src/live/wire.ts'

const ACCOUNTING = { place: 'live.test.invalid', costUnit: 'USD' } as const
const END_CALL =
  'True when: with these words the caller ends the call: says goodbye, or asks to hang up, stop or end the call.\nFalse when: the caller asks for anything to be done, or the words only close a topic and the call goes on.'
const FAREWELL =
  'True when: the assistant has just said goodbye to the caller to end the call.\nFalse when: the assistant is doing or promising work, asking something, or the call goes on.'
const ASKS: readonly LiveAsk[] = [
  { name: 'end_call', about: 'caller', instructions: END_CALL, from: 0.9 },
  { name: 'farewell', about: 'model', instructions: FAREWELL, from: 0.9 },
]
const TRIGGERS = [
  {
    type: 'decisions',
    event_type: 'session.input_transcript.delta',
    decisions: { questions: [{ type: 'predicate', name: 'end_call', instructions: END_CALL }] },
  },
  {
    type: 'decisions',
    event_type: 'session.output_transcript.delta',
    decisions: { questions: [{ type: 'predicate', name: 'farewell', instructions: FAREWELL }] },
  },
]

describe('the questions of a live request said when the session is made (C503)', () => {
  const start = { model: 'gpt-live-1.1', instructions: 'Talk.', history: [], voice: 'marin' }

  it('are one trigger a side, on the transcript of that side, the questions in the order asked', () => {
    const linked = startMessage({ ...start, audio: 'pcm16', asks: ASKS })
    expect('ok' in linked && linked.ok.session).toEqual({
      model: 'gpt-live-1.1',
      instructions: 'Talk.',
      audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } },
      delegation: { type: 'client' },
      triggers: TRIGGERS,
    })
    const direct = directSession({ ...start, asks: ASKS })
    expect('ok' in direct && direct.ok['triggers']).toEqual(TRIGGERS)
    const callerOnly = directSession({ ...start, asks: [ASKS[0]!, { ...ASKS[0]!, name: 'stop' }] })
    expect('ok' in callerOnly && callerOnly.ok['triggers']).toEqual([
      {
        ...TRIGGERS[0],
        decisions: {
          questions: [
            { type: 'predicate', name: 'end_call', instructions: END_CALL },
            { type: 'predicate', name: 'stop', instructions: END_CALL },
          ],
        },
      },
    ])
  })

  it('leave the session byte for byte as without them when there are none', () => {
    for (const asks of [undefined, []]) {
      const linked = startMessage({ ...start, audio: 'pcm16', ...(asks && { asks }) })
      expect('ok' in linked && JSON.stringify(linked.ok)).toBe(
        '{"type":"session.start","event_id":"start","session":{"model":"gpt-live-1.1","instructions":"Talk.","audio":{"format":{"type":"audio/pcm","rate":24000},"output":{"voice":"marin"}},"delegation":{"type":"client"}}}',
      )
      const direct = directSession({ ...start, ...(asks && { asks }) })
      expect('ok' in direct && JSON.stringify(direct.ok)).toBe(
        '{"model":"gpt-live-1.1","instructions":"Talk.","audio":{"output":{"voice":"marin"}},"delegation":{"type":"client"},"client":{"data_channel":{"allowed_client_events":[],"allowed_server_events":[]}}}',
      )
    }
  })
})

type Who = 'caller' | 'model'
const TYPE = { caller: 'session.input_transcript.delta', model: 'session.output_transcript.delta' }
const delta = (who: Who, id: string, startMs: number, endMs: number, text: string) => ({
  type: TYPE[who],
  start_ms: startMs,
  end_ms: endMs,
  delta: text,
  event_id: id,
})
const decision = (
  source: string,
  type: string,
  answers: readonly (readonly [string, number])[],
): Record<string, unknown> => ({
  event_id: `dec_${source}`,
  type: 'decision.event',
  delegation_id: null,
  event: {
    type: 'decision.completed',
    decision: {
      model: 'gpt-6-luna',
      answers: answers.map(([name, probability]) => ({ type: 'predicate', name, probability })),
      usage: { input_tokens: 193 },
    },
  },
  source_event_id: source,
  source_event_type: type,
  trigger_id: 'trg_1',
})
const caller = (source: string, p: number, name = 'end_call') =>
  decision(source, TYPE.caller, [[name, p]])
const model = (source: string, p: number, name = 'farewell') =>
  decision(source, TYPE.model, [[name, p]])
const said = (who: Who, startMs: number, endMs: number, text: string): LiveEvent => ({
  t: 'transcript',
  who,
  startMs,
  endMs,
  text,
})
const answer = (
  name: string,
  who: Who,
  probability: number,
  startMs: number,
  endMs: number,
): LiveEvent => ({ t: 'answer', name, who, probability, startMs, endMs })

describe('a decision of the upstream read from its message (C503)', () => {
  it('names the delta it answers, whose transcript, and each answer', () => {
    expect(factsOf(caller('event_a', 0.97), ACCOUNTING)).toEqual([
      {
        kind: 'decided',
        source: 'event_a',
        who: 'caller',
        answers: [{ name: 'end_call', probability: 0.97 }],
      },
    ])
    expect(factsOf(model('event_b', 1), ACCOUNTING)).toEqual([
      {
        kind: 'decided',
        source: 'event_b',
        who: 'model',
        answers: [{ name: 'farewell', probability: 1 }],
      },
    ])
  })

  it.each([
    ['of no transcript', decision('event_a', 'session.delegation.created', [['end_call', 1]])],
    ['that is not completed', { ...caller('event_a', 1), event: { type: 'decision.failed' } }],
    ['without its source', { ...caller('event_a', 1), source_event_id: null }],
  ])('makes no fact of a decision %s', (_case, message) => {
    expect(factsOf(message, ACCOUNTING)).toEqual([])
  })

  it('reads the identity of a delta, and of nothing else that has none', () => {
    expect(deltaIdOf(delta('caller', 'event_x', 0, 200, 'hi'))).toBe('event_x')
    expect(deltaIdOf({ type: 'session.input_transcript.delta' })).toBe(null)
    expect(deltaIdOf('event_x')).toBe(null)
  })
})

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

function hearing(asks: readonly LiveAsk[] = ASKS, callerSilenceMs: number | 'default' = 0) {
  const time = clock()
  const out: LiveFact[] = []
  const segments = transcriptSegments({
    emit: fact => void out.push(fact),
    timer: time.timer,
    asks,
    ...(callerSilenceMs === 'default' ? {} : { callerSilenceMs }),
  })
  const hear = (message: unknown) => {
    for (const fact of factsOf(message, ACCOUNTING)) segments.take(fact, deltaIdOf(message))
  }
  const events = () => out.flatMap(fact => (fact.kind === 'event' ? [fact.event] : []))
  return { hear, events, advance: time.advance, end: segments.end, pending: time.pending }
}

describe('the answer of the last delta of a segment, given out after that segment (C503)', () => {
  it('comes right after its segment when the answer came while the segment was open', () => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Bye'))
    s.hear(caller('d1', 0.95))
    expect(s.events()).toEqual([])
    s.advance(SEGMENT_QUIET_MS)
    expect(s.events()).toEqual([
      said('caller', 0, 200, 'Bye'),
      answer('end_call', 'caller', 0.95, 0, 200),
    ])
  })

  it('comes at once when its answer comes after the segment was given out', () => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Okay,'))
    s.hear(delta('caller', 'd2', 200, 400, ' bye.'))
    expect(s.events()).toEqual([said('caller', 0, 400, 'Okay, bye.')])
    s.hear(caller('d2', 0.9))
    expect(s.events().at(-1)).toEqual(answer('end_call', 'caller', 0.9, 0, 400))
  })

  it('is not given out under the line, whenever it came', () => {
    const early = hearing()
    early.hear(delta('caller', 'd1', 0, 200, 'Bye'))
    early.hear(caller('d1', 0.89))
    early.advance(SEGMENT_QUIET_MS)
    const late = hearing()
    late.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    late.hear(caller('d1', 0.89))
    expect(early.events()).toEqual([said('caller', 0, 200, 'Bye')])
    expect(late.events()).toEqual([said('caller', 0, 200, 'Bye.')])
  })

  it('counts only the last delta: an answer of an earlier one, before or after the segment was given out, is not given out', () => {
    const open = hearing()
    open.hear(delta('caller', 'd1', 0, 200, 'Goodbye'))
    open.hear(caller('d1', 1))
    open.hear(delta('caller', 'd2', 200, 400, ' and book it.'))
    open.hear(caller('d2', 0))
    const after = hearing()
    after.hear(delta('caller', 'd1', 0, 200, 'Goodbye'))
    after.hear(delta('caller', 'd2', 200, 400, ' and book it.'))
    after.hear(caller('d2', 0))
    after.hear(caller('d1', 1))
    const unanswered = hearing()
    unanswered.hear(delta('caller', 'd1', 0, 200, 'Goodbye'))
    unanswered.hear(delta('caller', 'd2', 200, 400, ' and book it'))
    unanswered.hear(caller('d1', 1))
    unanswered.advance(SEGMENT_QUIET_MS)
    expect(unanswered.events()).toEqual([said('caller', 0, 400, 'Goodbye and book it')])
    for (const s of [open, after])
      expect(s.events()).toEqual([said('caller', 0, 400, 'Goodbye and book it.')])
  })

  it('takes the answers by the delta they name, not by the order they came in', () => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Book it,'))
    s.hear(delta('caller', 'd2', 200, 400, ' bye.'))
    s.hear(caller('d2', 1))
    s.hear(caller('d1', 0))
    expect(s.events()).toEqual([
      said('caller', 0, 400, 'Book it, bye.'),
      answer('end_call', 'caller', 1, 0, 400),
    ])
  })

  it('gives out nothing for an answer that never comes, and nothing when it comes after the end', () => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.end()
    s.hear(caller('d1', 1))
    expect(s.events()).toEqual([said('caller', 0, 200, 'Bye.')])
  })

  it.each([
    ['names no delta heard', caller('d9', 1)],
    ['answers a question asked of the other side', decision('d1', TYPE.caller, [['farewell', 1]])],
    ['names a delta of the other side', decision('d1', TYPE.model, [['farewell', 1]])],
    ['answers a question nobody asked', caller('d1', 1, 'weather')],
  ])('gives out nothing for an answer that %s', (_case, message) => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.hear(message)
    expect(s.events()).toEqual([said('caller', 0, 200, 'Bye.')])
  })

  it('gives an answer out once though it came twice, and none for a blank segment', () => {
    const s = hearing()
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.hear(caller('d1', 1))
    s.hear(caller('d1', 1))
    s.hear(delta('caller', 'd2', 5000, 5200, '  '))
    s.hear(caller('d2', 1))
    s.advance(SEGMENT_QUIET_MS)
    expect(s.events()).toEqual([
      said('caller', 0, 200, 'Bye.'),
      answer('end_call', 'caller', 1, 0, 200),
    ])
  })

  it('weighs each side by its own questions, and keeps an answer after its segment while that one is held', () => {
    const s = hearing()
    s.hear(delta('caller', 'c1', 0, 200, 'Okay'))
    s.hear(delta('model', 'm1', 300, 500, 'Bye then.'))
    s.hear(model('m1', 0.97))
    expect(s.events()).toEqual([])
    s.hear(delta('caller', 'c2', 200, 400, ', bye.'))
    const held = [
      said('caller', 0, 400, 'Okay, bye.'),
      said('model', 300, 500, 'Bye then.'),
      answer('farewell', 'model', 0.97, 300, 500),
    ]
    expect(s.events()).toEqual(held)
    s.hear(caller('c2', 0.93))
    expect(s.events()).toEqual([...held, answer('end_call', 'caller', 0.93, 0, 400)])
  })

  it('gives out no answer of a call that asks nothing', () => {
    const s = hearing([])
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.hear(caller('d1', 1))
    expect(s.events()).toEqual([said('caller', 0, 200, 'Bye.')])
  })

  it('gives the answers of one decision out in the order of the questions, not the order they came in', () => {
    const stop = { ...ASKS[0]!, name: 'stop' }
    const s = hearing([stop, ASKS[0]!])
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.hear(
      decision('d1', TYPE.caller, [
        ['end_call', 0.95],
        ['stop', 0.91],
      ]),
    )
    expect(s.events()).toEqual([
      said('caller', 0, 200, 'Bye.'),
      answer('stop', 'caller', 0.91, 0, 200),
      answer('end_call', 'caller', 0.95, 0, 200),
    ])
  })
})

describe('an answer about the caller, given out once the caller has said nothing for a while (C503)', () => {
  it('waits CALLER_MARKED_SILENCE_MS after a marked caller sentence and CALLER_SILENCE_MS after an unmarked or single-char one by default', () => {
    expect(CALLER_MARKED_SILENCE_MS).toBe(1600)
    expect(CALLER_SILENCE_MS).toBe(1850)
    const marked = hearing(ASKS, 'default')
    marked.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    marked.hear(caller('d1', 0.95))
    expect(marked.events()).toEqual([said('caller', 0, 200, 'Bye.')])
    marked.advance(CALLER_MARKED_SILENCE_MS - 1)
    expect(marked.events()).toEqual([said('caller', 0, 200, 'Bye.')])
    marked.advance(CALLER_MARKED_SILENCE_MS)
    expect(marked.events()).toEqual([
      said('caller', 0, 200, 'Bye.'),
      answer('end_call', 'caller', 0.95, 0, 200),
    ])

    const unmarked = hearing(ASKS, 'default')
    unmarked.hear(delta('caller', 'd2', 0, 200, 'Bye'))
    unmarked.hear(caller('d2', 0.95))
    unmarked.advance(CALLER_SILENCE_MS - 1)
    expect(unmarked.events()).toEqual([said('caller', 0, 200, 'Bye')])
    unmarked.advance(CALLER_SILENCE_MS)
    expect(unmarked.events()).toEqual([
      said('caller', 0, 200, 'Bye'),
      answer('end_call', 'caller', 0.95, 0, 200),
    ])

    const singlePunct = hearing(ASKS, 'default')
    singlePunct.hear(delta('caller', 'd3', 0, 200, '.'))
    singlePunct.hear(caller('d3', 0.95))
    singlePunct.advance(CALLER_SILENCE_MS - 1)
    expect(singlePunct.events()).toEqual([said('caller', 0, 200, '.')])
    singlePunct.advance(CALLER_SILENCE_MS)
    expect(singlePunct.events()).toEqual([
      said('caller', 0, 200, '.'),
      answer('end_call', 'caller', 0.95, 0, 200),
    ])

    const twoCharTrailingSpace = hearing(ASKS, 'default')
    twoCharTrailingSpace.hear(delta('caller', 'd4', 0, 200, ' 好'))
    twoCharTrailingSpace.advance(100)
    twoCharTrailingSpace.hear(delta('caller', 'd5', 1700, 1800, '。 '))
    twoCharTrailingSpace.hear(caller('d5', 0.95))
    twoCharTrailingSpace.advance(100 + CALLER_MARKED_SILENCE_MS - 1)
    expect(twoCharTrailingSpace.events()).toEqual([said('caller', 0, 1800, '好。')])
    twoCharTrailingSpace.advance(100 + CALLER_MARKED_SILENCE_MS)
    expect(twoCharTrailingSpace.events()).toEqual([
      said('caller', 0, 1800, '好。'),
      answer('end_call', 'caller', 0.95, 0, 1800),
    ])

    const splitPastGap = hearing(ASKS, 'default')
    splitPastGap.hear(delta('caller', 'd6', 0, 200, '好'))
    splitPastGap.advance(100)
    splitPastGap.hear(delta('caller', 'd7', 1701, 1800, '。'))
    splitPastGap.hear(caller('d7', 0.95))
    splitPastGap.advance(100 + CALLER_SILENCE_MS - 1)
    expect(splitPastGap.events()).toEqual([
      said('caller', 0, 200, '好'),
      said('caller', 1701, 1800, '。'),
    ])
    splitPastGap.advance(100 + CALLER_SILENCE_MS)
    expect(splitPastGap.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 1701, 1800))
  })

  it('counts the silence from the last delta, not from when the segment was given out or the answer came', () => {
    const unmarked = hearing(ASKS, 2000)
    unmarked.hear(delta('caller', 'd1', 0, 200, 'Bye'))
    unmarked.hear(caller('d1', 0.95))
    unmarked.advance(SEGMENT_QUIET_MS)
    expect(unmarked.events()).toEqual([said('caller', 0, 200, 'Bye')])
    unmarked.advance(1999)
    expect(unmarked.events()).toEqual([said('caller', 0, 200, 'Bye')])
    unmarked.advance(2000)
    expect(unmarked.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 200))
    const answeredLate = hearing(ASKS, 2000)
    answeredLate.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    answeredLate.advance(1200)
    answeredLate.hear(caller('d1', 0.95))
    answeredLate.advance(1999)
    expect(answeredLate.events()).toEqual([said('caller', 0, 200, 'Bye.')])
    answeredLate.advance(2000)
    expect(answeredLate.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 200))
  })

  it('comes at once when its answer comes after the silence is over', () => {
    const s = hearing(ASKS, 2000)
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.advance(2500)
    expect(s.events()).toEqual([said('caller', 0, 200, 'Bye.')])
    s.hear(caller('d1', 0.95))
    expect(s.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 200))
  })

  it('starts the silence again at each delta of the caller', () => {
    const s = hearing(ASKS, 2000)
    s.hear(delta('caller', 'd1', 0, 200, 'Okay'))
    s.advance(1000)
    s.hear(delta('caller', 'd2', 1000, 1200, ' bye'))
    s.hear(caller('d2', 0.95))
    s.advance(2999)
    expect(s.events()).toEqual([said('caller', 0, 1200, 'Okay bye')])
    s.advance(3000)
    expect(s.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 1200))
  })

  it('drops it when the caller says anything before the silence is over, and when the call ends', () => {
    const again = hearing(ASKS, 2000)
    again.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    again.hear(caller('d1', 0.95))
    again.advance(1500)
    again.hear(delta('caller', 'd2', 2000, 2200, ' Oh wait'))
    again.advance(10_000)
    expect(again.events()).toEqual([
      said('caller', 0, 200, 'Bye.'),
      said('caller', 2000, 2200, 'Oh wait'),
    ])
    const ended = hearing(ASKS, 2000)
    ended.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    ended.hear(caller('d1', 0.95))
    ended.end()
    ended.advance(10_000)
    expect(ended.events()).toEqual([said('caller', 0, 200, 'Bye.')])
  })

  it('waits the same in a call that asks only about the caller', () => {
    const s = hearing(
      ASKS.filter(ask => ask.about === 'caller'),
      'default',
    )
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    s.hear(caller('d1', 0.95))
    expect(s.events()).toEqual([said('caller', 0, 200, 'Bye.')])
    s.advance(CALLER_MARKED_SILENCE_MS)
    expect(s.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 200))
  })

  it('starts no clock in a call that asks nothing about the caller', () => {
    const s = hearing(
      ASKS.filter(ask => ask.about === 'model'),
      'default',
    )
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    expect(s.pending()).toBe(0)
  })

  it('leaves no clock running once the call has ended', () => {
    const s = hearing(ASKS, 2000)
    s.hear(delta('caller', 'd1', 0, 200, 'Bye.'))
    expect(s.pending()).toBe(1)
    s.end()
    expect(s.pending()).toBe(0)
  })

  it('makes no answer about the model wait, and the model speaking neither drops one nor starts the silence again', () => {
    const s = hearing(ASKS, 2000)
    s.hear(delta('caller', 'c1', 0, 200, 'Bye.'))
    s.hear(caller('c1', 0.95))
    s.advance(1000)
    s.hear(delta('model', 'm1', 300, 500, 'Bye then.'))
    s.hear(model('m1', 0.97))
    expect(s.events()).toEqual([
      said('caller', 0, 200, 'Bye.'),
      said('model', 300, 500, 'Bye then.'),
      answer('farewell', 'model', 0.97, 300, 500),
    ])
    s.advance(2000)
    expect(s.events().at(-1)).toEqual(answer('end_call', 'caller', 0.95, 0, 200))
  })
})

function recorded(name: string): readonly LiveEvent[] {
  const url = new URL(`fixtures/live/probe-503-${name}.jsonl`, import.meta.url)
  const lines = readFileSync(url, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line) as Readonly<{ t: number; ev: unknown }>)
  const s = hearing()
  for (const { t, ev } of lines) {
    s.advance(t)
    s.hear(ev)
  }
  s.advance(lines.at(-1)!.t + SEGMENT_QUIET_MS)
  s.end()
  return s.events()
}
const BYE = '好的,就这样,挂了吧,再见。'
const delegated = (id: string, offsetMs: number): LiveEvent => ({ t: 'delegation', id, offsetMs })

describe('the answers of real calls (probe 503, 2026-12-08)', () => {
  it('gives out one end_call right after the caller says goodbye, over the socket and on the side channel', () => {
    expect(recorded('bye')).toEqual([
      said('caller', 1400, 4800, BYE),
      answer('end_call', 'caller', 1, 1400, 4800),
      said('model', 4200, 5400, '好,再见。'),
    ])
    expect(recorded('direct')).toEqual([
      said('caller', 2400, 5600, BYE),
      answer('end_call', 'caller', 1, 2400, 5600),
      said('model', 5000, 6400, '嗯,好,拜拜。'),
    ])
  })

  it('gives out end_call and then farewell when the model says goodbye too', () => {
    expect(recorded('bye2')).toEqual([
      said('caller', 1400, 4800, BYE),
      answer('end_call', 'caller', 1, 1400, 4800),
      said('model', 4400, 6400, '嗯,好呀,那再见,保重。'),
      answer('farewell', 'model', 1, 4400, 6400),
    ])
  })

  it('gives out no answer when the caller asks for work, though half a sentence once went to 0.5; the delegation comes as before', () => {
    expect(recorded('work')).toEqual([
      said('caller', 1600, 5200, '帮我查一下工作目录里的 notes 文件写了什么'),
      delegated('item_EsrT1XdA9KyLaKcH2yug8', 5200),
      said('model', 5400, 8400, '好,我来查一下 notes 文件......'),
    ])
    expect(recorded('order')).toEqual([
      said('caller', 1200, 3600, '就这样定吧,帮我下单'),
      delegated('item_EsrTMWQQlKFd60adb82Ce', 3600),
      said('model', 4000, 5200, '好的,我来帮你。'),
    ])
    expect(recorded('order2')).toEqual([
      said('caller', 1600, 3800, '就这样定吧,帮我下单。'),
      said('model', 1800, 5600, '好的,嗯,没问题,我来帮你处理下单。'),
      delegated('item_EsriB0cvW2ZKPBiP3j8FT', 6200),
      said('model', 6600, 9800, '好嘞,我看一下订单信息哦。'),
      said('model', 10200, 11600, '嗯...'),
    ])
  })
})
