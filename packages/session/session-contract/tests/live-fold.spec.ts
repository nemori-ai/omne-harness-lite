import { wasDelivered } from '../src/model-provenance.ts'
import fc from 'fast-check'
import type { Message } from '@omne-harness/message'
import { describe, expect, it } from 'vitest'
import type { InputId, InputSourceName, WorkSnapshot } from '@omne-harness/session-contract'
import {
  TESTING_SOURCES,
  evidence,
  succeeded,
  testingDerivedInputs,
} from '@omne-harness/session-contract/testing'
import { decodeEntry } from '../src/entries.ts'
import type { HistoryEntry } from '../src/faces.ts'
import { prepareEntriesTerms } from '../src/input-sources.ts'
import { decideLive, isLiveInput, liveInputId } from '../src/live-heard.ts'
import { foldLive, type LiveFrameFact } from '../src/live-fold.ts'
import { judgeSourceReach } from '../src/source-reach.ts'
import { commitEntries, observation } from './background-scene.ts'
import {
  LIVE_CALL,
  atOf,
  deliverLive,
  heardFrame,
  liveProducer,
  modelRows,
  openedLive,
  replyLive,
  type OpenedLive,
} from './live-scene.ts'

const LIVE = TESTING_SOURCES.live
const TRACE = TESTING_SOURCES.trace
const BACKGROUND = TESTING_SOURCES.outcome
const TERMS = prepareEntriesTerms(testingDerivedInputs())
const ORIGIN = {
  owner: 'model',
  via: 'entries',
  source: evidence('seen'),
} as HistoryEntry['origin']

const call = LIVE_CALL
const SEVEN: readonly LiveFrameFact[] = [
  { call, kind: 'started', seq: 1 },
  { call, kind: 'transcript', seq: 2, who: 'caller', text: 'hi', startMs: 0, endMs: 9 },
  { call, kind: 'delegation', seq: 3 },
  { call, kind: 'asleep', seq: 4 },
  { call, kind: 'awake', seq: 5 },
  { call, kind: 'command', seq: 6 },
  { call, kind: 'gap', from: 7, to: 8 },
  { call, kind: 'ended' },
]
// Every kind of frame once: an answer comes on the live-call source, as a delegation does (C503).
const EVERY: readonly LiveFrameFact[] = [...SEVEN, { call, kind: 'answer', seq: 9 }]
const SOURCE_OF: Readonly<Record<LiveFrameFact['kind'], InputSourceName>> = {
  started: TRACE,
  transcript: TRACE,
  delegation: LIVE,
  answer: LIVE,
  asleep: TRACE,
  awake: TRACE,
  command: TRACE,
  gap: LIVE,
  ended: LIVE,
}

function routedOf(snapshot: WorkSnapshot, frame: LiveFrameFact) {
  const step = decideLive(snapshot, heardFrame(frame), ORIGIN, TERMS)
  if (step.kind !== 'entries') throw new Error(`refused: ${JSON.stringify(step)}`)
  const decoded = step.entries.map((entry, at) =>
    decodeEntry({ ...entry, id: String(9 + at), revision: '1' } as HistoryEntry),
  )
  const [message, routed] = decoded.map(entry => {
    if (!('ok' in entry)) throw new Error('an entry that does not decode')
    return entry.ok
  })
  if (routed?.kind !== 'intake.routed' || !('source' in routed)) throw new Error('no routed entry')
  if (message?.kind !== 'message.system_reminder') throw new Error('no reminder entry')
  return { routed, message: message.message }
}

describe('a live call brings inputs of two sources (SE-48, Session SPEC: input sources)', () => {
  it('routes each kind of frame to its source; the live-call one wakes an active Run, the trace one never', async () => {
    const { s } = await openedLive()
    const snapshot = await s.read()
    for (const run of [snapshot.run, { kind: 'none' } as const]) {
      const decided = EVERY.map(frame => {
        const { routed } = routedOf({ ...snapshot, run }, frame)
        return [frame.kind, routed.source.name, routed.source.wakes]
      })
      const active = run.kind === 'active'
      expect(decided).toEqual(
        EVERY.map(frame => [
          frame.kind,
          SOURCE_OF[frame.kind],
          SOURCE_OF[frame.kind] === LIVE && active,
        ]),
      )
    }
  })

  it('keeps the typed frame with the routing, and the words the producer said beside it', async () => {
    const { s } = await openedLive()
    const snapshot = await s.read()
    const frame = SEVEN[1]!
    const { routed } = routedOf(snapshot, frame)
    expect(routed.frame).toEqual(frame)
    expect(routed.said).toEqual({ ...frame })
  })

  it('hides the message of a trace input and of a gap from the model, never from people', async () => {
    const { s } = await openedLive()
    const snapshot = await s.read()
    const seen = EVERY.map(frame => {
      const { message } = routedOf(snapshot, frame)
      return [frame.kind, message.blocks.map(block => block.visibility)]
    })
    const hidden = { toHuman: true, toModel: false }
    const shown = { toHuman: true, toModel: true }
    expect(seen).toEqual(
      EVERY.map(frame => [
        frame.kind,
        [SOURCE_OF[frame.kind] === TRACE || frame.kind === 'gap' ? hidden : shown],
      ]),
    )
  })
})

async function admit(c: OpenedLive, frames: readonly LiveFrameFact[], name = 'f', after = 0) {
  const seen = observation(c, name, after, [frames.map(heardFrame)], 'model-received')
  succeeded(await commitEntries(c, seen), `frames ${name}`)
  return frames.map(frame => liveInputId(liveProducer(frame.call), atOf(frame)))
}

const lines = (text: string) => text.split('\n')
const textOf = (row: Readonly<{ message: Message }>) =>
  row.message.blocks.map(block => ('text' in block ? block.text : '')).join('')

describe('what the model view holds of a live call (Session SPEC: when an input enters the model view)', () => {
  it('holds no message of a trace input; one reminder for a delegation and one for the end', async () => {
    const c = await openedLive()
    const inputs = await admit(c, SEVEN)
    succeeded(await deliverLive(c, 'all', inputs), 'deliver')
    const rows = await modelRows(c)
    const texts = rows.map(textOf)
    expect(texts).toEqual([
      `Live call ${call}: heard seq-3.`,
      `Live call ${call}: heard ended.`,
      [`Live call ${call}, frames 2-8:`, '[0-9] caller: hi', '[frames 7-8 dropped]'].join('\n'),
    ])
  })

  it('folds one take: one reminder per call, its lines in frame order, the commands left out', async () => {
    const c = await openedLive('live', [LIVE_CALL, 'call-b'])
    const b = 'call-b'
    const frames: LiveFrameFact[] = [
      {
        call,
        kind: 'transcript',
        seq: 1,
        who: 'caller',
        text: 'book a table',
        startMs: 0,
        endMs: 900,
      },
      { call: b, kind: 'transcript', seq: 1, who: 'model', text: 'on it', startMs: 5, endMs: 40 },
      {
        call,
        kind: 'transcript',
        seq: 2,
        who: 'model',
        text: 'for how many?',
        startMs: 950,
        endMs: 1500,
      },
      { call, kind: 'gap', from: 3, to: 4 },
      { call, kind: 'command', seq: 5 },
      { call, kind: 'transcript', seq: 6, who: 'caller', text: 'two', startMs: 2100, endMs: 2300 },
    ]
    const inputs = await admit(c, frames)
    const before = (await modelRows(c)).length
    succeeded(await deliverLive(c, 'take', inputs), 'deliver')
    const added = (await modelRows(c)).slice(before)
    expect(added.map(row => [row.message.role, textOf(row)])).toEqual([
      [
        'system_reminder',
        [
          `Live call ${call}, frames 1-6:`,
          '[0-900] caller: book a table',
          '[950-1500] model: for how many?',
          '[frames 3-4 dropped]',
          '[2100-2300] caller: two',
        ].join('\n'),
      ],
      ['system_reminder', [`Live call ${b}, frames 1-1:`, '[5-40] model: on it'].join('\n')],
    ])
    // What was said aloud came as an input: a compaction keeps it, unlike what tells of the state of things.
    expect(added.map(row => wasDelivered(row as never))).toEqual([true, true])
    expect(added.map(row => row.message.blocks.map(block => block.visibility))).toEqual([
      [{ toHuman: false, toModel: true }],
      [{ toHuman: false, toModel: true }],
    ])
  })

  it('names a reminder by its call and the first and last frame it covers', () => {
    const one = { call, kind: 'transcript', seq: 1, who: 'caller', text: 'a' } as const
    const [x] = foldLive([one])
    const [y] = foldLive([{ ...one, text: 'b' }])
    const [z] = foldLive([one, { ...one, seq: 2 }])
    expect(x?.message.id).toBe(y?.message.id)
    expect(z?.message.id).not.toBe(x?.message.id)
    expect(x?.message.blocks.map(block => ('text' in block ? block.text : ''))).toEqual([
      `Live call ${call}, frames 1-1:\ncaller: a`,
    ])
    expect(foldLive([{ call, kind: 'command', seq: 1 }])).toEqual([])
  })
})

type Gen = Readonly<{ call: string; kind: 'caller' | 'model' | 'gap' | 'command' | 'asleep' }>

/** The frames of a few calls, interleaved; each call numbers its own, a gap covers two numbers. */
function framesOf(script: readonly Gen[]): LiveFrameFact[] {
  const next = new Map<string, number>()
  return script.map(({ call: of, kind }) => {
    const seq = next.get(of) ?? 1
    next.set(of, seq + (kind === 'gap' ? 2 : 1))
    if (kind === 'gap') return { call: of, kind: 'gap', from: seq, to: seq + 1 }
    if (kind === 'command' || kind === 'asleep') return { call: of, kind, seq }
    return {
      call: of,
      kind: 'transcript',
      seq,
      who: kind,
      text: `${of} ${seq}`,
      startMs: seq,
      endMs: seq + 1,
    }
  })
}

const lineFor = (frame: LiveFrameFact): string | null =>
  frame.kind === 'gap'
    ? `[frames ${frame.from}-${frame.to} dropped]`
    : frame.kind === 'transcript'
      ? `[${frame.startMs}-${frame.endMs}] ${frame.who}: ${frame.text}`
      : null

describe('the fold, over any frames taken in any batches (SE-48)', () => {
  it('puts each transcript and each gap in exactly one reminder, the same each time, never rewritten', async () => {
    const CALLS = ['call-a', 'call-b', 'call-c']
    const script = fc.record({
      gens: fc.array(
        fc.record({
          call: fc.constantFrom(...CALLS),
          kind: fc.constantFrom('caller', 'model', 'gap', 'command', 'asleep'),
        }),
        { minLength: 1, maxLength: 10 },
      ),
      cuts: fc.array(fc.nat({ max: 10 }), { maxLength: 4 }),
    })
    const distinct = new Set<string>()
    await fc.assert(
      fc.asyncProperty(script, async ({ gens, cuts }) => {
        distinct.add(JSON.stringify({ gens, cuts }))
        const c = await openedLive('live', CALLS)
        const frames = framesOf(gens)
        const inputs = await admit(c, frames)
        const ends = [...new Set([...cuts.map(cut => cut % (frames.length + 1)), frames.length])]
          .filter(cut => cut > 0)
          .sort((x, y) => x - y)
        const seen: string[] = []
        let before: readonly string[] = []
        for (const [at, end] of ends.entries()) {
          const from = at === 0 ? 0 : ends[at - 1]!
          const batch = frames.slice(from, end)
          succeeded(await deliverLive(c, `b${at}`, inputs.slice(from, end)), `batch ${at}`)
          const rows = await modelRows(c)
          const all = rows.map(row => `${row.message.id}\n${textOf(row)}`)
          expect(all.slice(0, before.length)).toEqual(before)
          const added = rows.slice(before.length).map(row => row.message)
          expect(foldLive(batch).map(fold => fold.message)).toEqual(added)
          expect(foldLive(batch)).toEqual(foldLive(batch))
          for (const message of added) seen.push(...lines(textOf({ message })).slice(1))
          before = all
        }
        const expected = frames.flatMap(frame => {
          const line = lineFor(frame)
          return line === null ? [] : [`${frame.call} ${line}`]
        })
        const rows = await modelRows(c)
        const owned = rows.flatMap(row => {
          const [head, ...rest] = lines(textOf(row))
          const of = /^Live call (\S+), frames/u.exec(head ?? '')?.[1]
          return of === undefined ? [] : rest.map(line => `${of} ${line}`)
        })
        expect(owned.toSorted()).toEqual(expected.toSorted())
        expect(seen).toHaveLength(expected.length)
        expect(new Set(rows.map(row => row.message.id)).size).toBe(rows.length)
      }),
      { numRuns: 40 },
    )
    console.log(`the fold property saw ${distinct.size} distinct inputs`)
    expect(distinct.size).toBeGreaterThan(20)
  })
})

describe('a frame delivered twice is admitted once (SE-48)', () => {
  it('a trace frame given again in a later commit stays one input', async () => {
    const c = await openedLive()
    const frame: LiveFrameFact = { call, kind: 'transcript', seq: 1, who: 'caller', text: 'hi' }
    const seen = observation(c, 'once', 0, [[heardFrame(frame)]], 'model-received')
    succeeded(await commitEntries(c, seen), 'first')
    await commitEntries(c, seen)
    const input = liveInputId(liveProducer(), 'seq-1')
    expect((await c.s.read()).pending.filter(isLiveInput)).toEqual([input])
  })
})

describe('a frame a later take delivers again (SE-48, Session SPEC: deliveredTail)', () => {
  it('is in no second reminder: the first one already holds it', async () => {
    const c = await openedLive()
    const inputs = await admit(c, [
      { call, kind: 'transcript', seq: 1, who: 'caller', text: 'hi' },
      { call, kind: 'gap', from: 2, to: 2 },
    ])
    succeeded(await deliverLive(c, 'first', inputs), 'first delivery')
    succeeded(await replyLive(c, 'answer'), 'reply')
    succeeded(await deliverLive(c, 'again', inputs), 'second delivery')
    const rows = await modelRows(c)
    expect(rows.map(row => [row.message.role, textOf(row)])).toEqual([
      ['system_reminder', `Live call ${call}, frames 1-2:\ncaller: hi\n[frames 2-2 dropped]`],
      ['assistant', 'answer'],
    ])
  })
})

describe('whether a live call can still bring an input, named by either source (SE-46)', () => {
  it('judges the trace source as it judges the live-call source', async () => {
    const c = await openedLive()
    await admit(c, [{ call, kind: 'command', seq: 1 }])
    const snapshot = await c.s.read()
    const states = [
      snapshot,
      { ...snapshot, pending: [] as readonly InputId[] },
      {
        ...snapshot,
        pending: [] as readonly InputId[],
        consumptions: snapshot.consumptions.map(item => ({ ...item, delivered: evidence('end') })),
      },
    ]
    const judged = (named: InputSourceName) =>
      states.flatMap(state =>
        ['0', '1', '2'].map(through =>
          judgeSourceReach({
            snapshot: state,
            execution: c.execution,
            toolEntriesThrough: '0',
            modelEntriesThrough: through,
            named: [named],
            background: BACKGROUND,
            live: [LIVE, TRACE],
          }),
        ),
      )
    expect(judged(TRACE)).toEqual(judged(LIVE))
    expect(new Set(judged(TRACE))).toEqual(new Set(['waiting', 'not-interpreted', 'unreachable']))
  })
})
