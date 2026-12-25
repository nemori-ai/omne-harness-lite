import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  parseLoopGraph,
  type LoopData,
  type LoopGraph,
} from '@omne-harness/agent-contract'
import { start, step, type LoopEngineCall } from '../src/graph-engine/index.ts'
import { LIVE_LOOP } from '../src/official-loop/index.ts'

// AG-67 on the real graph of the official loop live, driven by the engine: the session spawned gets a message per
// handing (a delegation, the member typing, an entry that wakes it), never one for an ordinary entry.

const BUDGET = { transitions: 4000 }
const CALL = 'call-1'
const BACK = 'back-1'
const CEILING = 8

function parsed(raw: unknown): LoopGraph {
  const graph = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  if (!('ok' in graph)) throw new Error(JSON.stringify(graph.failure))
  return graph.ok
}

type Ref = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>
type Item =
  | Readonly<{
      kind: 'entry'
      source: string
      text: string
      refs: number
      wake: boolean
      quiet?: boolean
      carry: number
    }>
  | Readonly<{ kind: 'typed'; text: string }>
  | Readonly<{ kind: 'delegation' }>
  | Readonly<{ kind: 'words'; text: string }>
  | Readonly<{ kind: 'ended' }>
type Batch = readonly Item[]
export type Message = Readonly<{ to: string; text: string; media: readonly Ref[]; id?: string }>

const refOf = (key: string): Ref => ({
  storage: 'local',
  key,
  mediaType: 'image/png',
  bytes: '12',
  digest: `sha256:${key}`,
})

/** The inputs one batch is taken as, in the shape the engine's take feeds (`engine/take-steps.ts`). */
function inputsOf(batch: Batch, at: { n: number; ms: number }): LoopData[] {
  return batch.map(item => {
    at.n += 1
    const id = `in-${String(at.n)}`
    if (item.kind === 'typed') return { id, source: 'session.member', text: item.text, media: [] }
    if (item.kind === 'ended')
      return {
        id,
        source: 'session.live-call',
        text: '',
        media: [],
        live: { call: CALL, ended: { how: 'completed' } },
      }
    if (item.kind === 'delegation')
      return {
        id,
        source: 'session.live-call',
        text: '',
        media: [],
        live: { call: CALL, event: { t: 'delegation', id: `d${String(at.n)}` } },
      }
    if (item.kind === 'words') {
      at.ms += 1000
      return {
        id,
        source: 'session.live-trace',
        text: item.text,
        media: [],
        live: {
          call: CALL,
          event: {
            t: 'transcript',
            who: 'caller',
            text: item.text,
            startMs: at.ms,
            endMs: at.ms + 500,
          },
        },
      }
    }
    const refs = Array.from({ length: item.refs }, (_, k) => refOf(`${id}-${String(k)}`))
    return {
      id,
      source: 'live.intake',
      text: item.text,
      media: refs,
      said: {
        source: item.source,
        text: item.text,
        ...(refs.length === 0 ? {} : { contents: refs }),
        ...(item.wake ? { wake: true } : {}),
        ...(item.quiet === undefined ? {} : { quiet: item.quiet }),
        carry: item.carry,
      },
    }
  })
}

const NODE_ANSWERS: Readonly<Record<string, readonly [string, LoopData]>> = {
  runtime_context: ['read', { values: { 'session.loop-selection': { previous: 'default' } } }],
  live_open: ['opened', { call: CALL }],
  agent: ['backgrounded', { backgrounded: { session: BACK } }],
  live_say: ['taken', {}],
  live_end: ['requested', {}],
  select_loop: ['selected', {}],
}

type Staging = Readonly<{
  message?: 'result' | 'failed' | 'blocked'
  spawn?: 'backgrounded' | 'failed'
}>
type Run = Readonly<{ messages: Message[]; told: string[]; held: LoopData }>

/** Runs the graph over the batches, each taken whole after the call opened: what the session spawned and the call got. */
export function runOf(graph: LoopGraph, batches: readonly Batch[], staging: Staging = {}): Run {
  const messages: Message[] = []
  const told: string[] = []
  const at = { n: 0, ms: 0 }
  const queue: LoopEngineCall[] = []
  let begun = start(graph, BUDGET)
  let state = begun.state
  queue.push(...begun.calls)
  let left = [[{ leg: true }] as const, ...batches]
  for (let guard = 0; queue.length > 0 && guard < 10_000; guard += 1) {
    const call = queue.shift()!
    if (call.ask.kind !== 'node') throw new Error('a withdrawal in a graph that maps nothing')
    const kind = call.ask.entry
    let answer: readonly [string, LoopData]
    if (kind === 'take') {
      const next = left[0]
      if (next === undefined) break
      left = left.slice(1)
      const inputs =
        'leg' in (next[0] ?? {})
          ? [{ id: 'leg', source: 'live.leg', text: '', media: [] }]
          : inputsOf(next as Batch, at)
      answer = ['taken', { inputs, progression: 'continue' }]
    } else if (kind === 'tool') {
      const request = call.ask.request as { name?: string; arguments?: LoopData }
      const args = request.arguments as { command?: string; params?: Record<string, LoopData> }
      if (request.name === 'Agents' && args.command === 'message') {
        const params = args.params as { to: string; text: string; media?: Ref[]; id?: string }
        messages.push({ ...params, media: params.media ?? [] })
      }
      answer = [staging.message ?? 'result', {}]
    } else if (kind === 'live_say') {
      told.push(String(call.ask.request['content']))
      answer = ['taken', {}]
    } else if (kind === 'agent' && staging.spawn === 'failed') answer = ['failed', {}]
    else if (kind === 'extend') answer = ['passed', { object: call.ask.request['object'] ?? null }]
    else if (kind === 'finish' || kind === 'fail') break
    else {
      const known = NODE_ANSWERS[kind]
      if (known === undefined) throw new Error(`no answer for a ${kind} node`)
      answer = known
    }
    const fed = step(graph, state, { call: call.call, outcome: answer[0], data: answer[1] }, BUDGET)
    if (!('ok' in fed)) throw new Error(`${call.place.node}: ${fed.failure.reason}`)
    if (fed.ok.state.fault !== null) throw new Error(`fault: ${fed.ok.state.fault.reason}`)
    state = fed.ok.state
    queue.push(...fed.ok.calls)
  }
  return { messages, told, held: state.root.vars['held'] ?? null }
}

export const messagesOf = (graph: LoopGraph, batches: readonly Batch[]): Message[] =>
  runOf(graph, batches).messages

const entry = fc.record({
  kind: fc.constant('entry' as const),
  source: fc.constantFrom('screen', 'calendar'),
  text: fc.constantFrom('', 'the screen shows a map', 'a mail arrived'),
  refs: fc.integer({ min: 0, max: 8 }),
  wake: fc.integer({ min: 0, max: 5 }).map(n => n === 0),
  carry: fc.integer({ min: 1, max: 4 }),
})
const typed = fc.record({
  kind: fc.constant('typed' as const),
  text: fc.constantFrom('hi', 'book it'),
})
const words = fc.record({
  kind: fc.constant('words' as const),
  text: fc.constantFrom('and', 'by train'),
})

/** A batch: entries and typing in any order; a delegation at most once, and the caller's words only beside it. */
const batch = fc
  .tuple(
    fc.array(fc.oneof({ arbitrary: entry, weight: 4 }, { arbitrary: typed, weight: 1 }), {
      maxLength: 4,
    }),
    fc.boolean(),
    fc.array(words, { maxLength: 2 }),
  )
  .map(([items, delegates, said]): Batch =>
    delegates ? [...items, ...said, { kind: 'delegation' }] : items,
  )
  .filter(items => items.length > 0)
  .filter(items => items.every(item => item.kind !== 'entry' || item.text !== '' || item.refs > 0))

const sequences = fc.array(batch, { minLength: 1, maxLength: 8 })

const count = (batches: readonly Batch[], is: (item: Item) => boolean) =>
  batches.flat().filter(is).length

describe('AG-67 on the real graph of the official loop live, with generated inputs (C8)', () => {
  const graph = parsed(LIVE_LOOP.definition.graph)

  it('the driver: a delegation is handed once with an identity its number gives, the member typing once', () => {
    expect(messagesOf(graph, [[{ kind: 'delegation' }]])).toEqual([
      { to: BACK, text: 'd1', media: [], id: 'live-d1' },
    ])
    expect(messagesOf(graph, [[{ kind: 'typed', text: 'hi' }]])).toEqual([
      { to: BACK, text: 'hi', media: [] },
    ])
    expect(
      messagesOf(graph, [[{ kind: 'words', text: 'by train' }, { kind: 'delegation' }]]),
    ).toEqual([{ to: BACK, text: 'd2\nby train', media: [], id: 'live-d2' }])
  })

  const plain = (
    text: string,
    refs = 0,
    source = 'screen',
    carry = 1,
  ): Extract<Item, { kind: 'entry' }> => ({
    kind: 'entry',
    source,
    text,
    refs,
    wake: false,
    carry,
  })
  const keys = (message: Message | undefined) => message?.media.map(ref => ref.key)

  it('an ordinary entry: its words go to the call at once, nothing to the session; it is kept', () => {
    const run = runOf(graph, [[plain('a map', 1)]])
    expect(run.told).toEqual(['a map'])
    expect(run.messages).toEqual([])
    expect(run.held).toEqual([
      { source: 'screen', seq: 0, text: 'a map', ref: null },
      { source: 'screen', seq: 0, text: '', ref: refOf('in-1-0') },
    ])
  })

  it('an entry of originals only is kept too, and the call is told nothing', () => {
    const run = runOf(graph, [[plain('', 2)], [{ kind: 'delegation' }]])
    expect(run.told).toEqual([])
    expect(run.messages).toEqual([
      { to: BACK, text: 'd2', media: [refOf('in-1-0'), refOf('in-1-1')], id: 'live-d2' },
    ])
  })

  it('a quiet entry keeps its words and originals for the worker without telling the call', () => {
    const quietEntry: Item = { ...plain('screen #1: changed', 1), quiet: true }
    const run = runOf(graph, [[quietEntry], [{ kind: 'delegation' }]])
    expect(run.told).toEqual([])
    expect(run.messages).toEqual([
      { to: BACK, text: 'd2\nscreen #1: changed', media: [refOf('in-1-0')], id: 'live-d2' },
    ])
    const wokeQuiet: Item = { ...plain('build stopped', 0, 'watch'), wake: true, quiet: true }
    const woke = runOf(graph, [[wokeQuiet]])
    expect(woke.told).toEqual([])
    expect(woke.messages).toEqual([{ to: BACK, text: 'build stopped', media: [] }])
  })

  it('a source keeps as many entries as it declares; a new one puts out its oldest, and no other source', () => {
    const run = runOf(graph, [
      [
        plain('one', 1),
        plain('mail', 0, 'calendar'),
        plain('two', 1),
        plain('three', 1, 'screen', 2),
      ],
      [plain('four', 1, 'screen', 2)],
      [{ kind: 'delegation' }],
    ])
    expect(run.messages).toEqual([
      {
        to: BACK,
        text: 'd6\nmail\nthree\nfour',
        media: [refOf('in-4-0'), refOf('in-5-0')],
        id: 'live-d6',
      },
    ])
  })

  it('a delegation hands what was kept, after the words said, and then nothing is kept', () => {
    const run = runOf(graph, [
      [plain('a map', 1)],
      [{ kind: 'words', text: 'by train' }, { kind: 'delegation' }, plain('a mail', 1, 'calendar')],
      [{ kind: 'delegation' }],
    ])
    expect(run.messages).toEqual([
      {
        to: BACK,
        text: 'd3\nby train\na map\na mail',
        media: [refOf('in-1-0'), refOf('in-4-0')],
        id: 'live-d3',
      },
      { to: BACK, text: 'd5', media: [], id: 'live-d5' },
    ])
    expect(run.held).toEqual([])
  })

  it('what the member types takes what was kept with it, at once', () => {
    const run = runOf(graph, [
      [plain('a map', 1), { kind: 'typed', text: 'book it' }, plain('later', 1)],
    ])
    expect(run.messages).toEqual([{ to: BACK, text: 'book it\na map', media: [refOf('in-1-0')] }])
    expect(run.told).toEqual(['a map', 'book it', 'later'])
    expect(run.held).toEqual([
      { source: 'screen', seq: 1, text: 'later', ref: null },
      { source: 'screen', seq: 1, text: '', ref: refOf('in-3-0') },
    ])
  })

  it('an entry that wakes is not kept: it goes at once with what was kept, its own words first', () => {
    const woke: Item = { ...plain('the build is done', 1, 'watch'), wake: true }
    const run = runOf(graph, [[plain('a map', 1), woke]])
    expect(run.told).toEqual(['a map', 'the build is done'])
    expect(run.messages).toEqual([
      { to: BACK, text: 'the build is done\na map', media: [refOf('in-1-0'), refOf('in-2-0')] },
    ])
    expect(run.held).toEqual([])
  })

  it('an entry that wakes with no words at all still says something', () => {
    const woke: Item = { ...plain('', 1, 'watch'), wake: true }
    expect(runOf(graph, [[woke]]).messages).toEqual([
      {
        to: BACK,
        text: 'An input source of the call handed originals with no words.',
        media: [refOf('in-1-0')],
      },
    ])
  })

  it('more originals than a message carries: the latest 8 go, the words say how many did not, none stays', () => {
    const run = runOf(graph, [
      [plain('old', 5, 'screen', 2), plain('new', 6, 'screen', 2)],
      [{ kind: 'delegation' }],
      [{ kind: 'delegation' }],
    ])
    expect(run.messages[0]?.text).toBe('d3\nold\nnew\n3 earlier originals are not attached.')
    expect(keys(run.messages[0])).toEqual([
      'in-1-3',
      'in-1-4',
      'in-2-0',
      'in-2-1',
      'in-2-2',
      'in-2-3',
      'in-2-4',
      'in-2-5',
    ])
    expect(run.messages[1]).toEqual({ to: BACK, text: 'd4', media: [], id: 'live-d4' })
  })

  it('a source that keeps three keeps three entries, however many originals each carries', () => {
    const run = runOf(graph, [
      [plain('one', 2, 'screen', 3), plain('two', 2, 'screen', 3), plain('three', 2, 'screen', 3)],
      [{ kind: 'delegation' }],
    ])
    expect(run.messages[0]?.text).toBe('d4\none\ntwo\nthree')
    expect(keys(run.messages[0])).toEqual([
      'in-1-0',
      'in-1-1',
      'in-2-0',
      'in-2-1',
      'in-3-0',
      'in-3-1',
    ])
  })

  it('exactly as many originals as a message carries all go, and the words say nothing of any left out', () => {
    const run = runOf(graph, [[plain('full', 8)], [{ kind: 'delegation' }]])
    expect(run.messages[0]?.text).toBe('d2\nfull')
    expect(run.messages[0]?.media).toHaveLength(8)
  })

  it.each(['failed', 'blocked'] as const)(
    'a handing that %s clears what was kept all the same',
    how => {
      const run = runOf(
        graph,
        [[plain('a map', 1)], [{ kind: 'delegation' }], [{ kind: 'delegation' }]],
        {
          message: how,
        },
      )
      expect(run.messages.map(message => message.media.length)).toEqual([1, 0])
    },
  )

  it('the end of the call clears what was kept: words typed after it go alone', () => {
    const run = runOf(graph, [
      [plain('a map', 1), { kind: 'ended' }, { kind: 'typed', text: 'thanks' }],
    ])
    expect(run.messages).toEqual([{ to: BACK, text: 'thanks', media: [] }])
    expect(run.held).toEqual([])
  })

  it('after the call ended an entry is told to no one and not kept', () => {
    const run = runOf(graph, [[{ kind: 'ended' }, plain('a map', 1)]])
    expect(run.told).toEqual([])
    expect(run.held).toEqual([])
  })

  it('with no session spawned nothing is kept, not even an entry that wakes; the call is still told', () => {
    const woke: Item = { ...plain('done', 1, 'watch'), wake: true }
    const run = runOf(graph, [[plain('a map', 1), woke]], { spawn: 'failed' })
    expect(run.messages).toEqual([])
    expect(run.held).toEqual([])
    expect(run.told.filter(text => text === 'a map' || text === 'done')).toEqual(['a map', 'done'])
  })

  // Slow: 400 generated runs through the real graph of the official loop are heavy CPU.
  it(
    'the session spawned gets one message per handing, none for an ordinary entry; each carries at most 8 media, each reference once',
    { tags: ['slow'] },
    () => {
      const seen = new Set<string>()
      fc.assert(
        fc.property(sequences, batches => {
          seen.add(JSON.stringify(batches))
          const messages = messagesOf(graph, batches)
          const handings =
            batches.filter(one => one.some(item => item.kind === 'delegation')).length +
            count(batches, item => item.kind === 'typed') +
            count(batches, item => item.kind === 'entry' && item.wake)
          expect(messages.length).toBe(handings)
          for (const message of messages) expect(message.media.length).toBeLessThanOrEqual(CEILING)
          const keys = messages.flatMap(message => message.media.map(ref => ref.key))
          expect(new Set(keys).size).toBe(keys.length)
        }),
        { numRuns: 400, seed: 2184 },
      )
      process.stdout.write(`C8: ${String(seen.size)} distinct sequences\n`)
      expect(seen.size).toBeGreaterThan(300)
    },
  )
})
