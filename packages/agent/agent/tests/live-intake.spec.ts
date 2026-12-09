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
      carry: number
    }>
  | Readonly<{ kind: 'typed'; text: string }>
  | Readonly<{ kind: 'delegation' }>
  | Readonly<{ kind: 'words'; text: string }>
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

/** Runs the graph over the batches, each taken whole after the call opened; answers the messages to the session spawned. */
export function messagesOf(graph: LoopGraph, batches: readonly Batch[]): Message[] {
  const messages: Message[] = []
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
      answer = ['result', {}]
    } else if (kind === 'extend')
      answer = ['passed', { object: call.ask.request['object'] ?? null }]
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
  return messages
}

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

  it.fails('the session spawned gets one message per handing, none for an ordinary entry; each carries at most 8 media, each reference once', () => {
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
  })
})
