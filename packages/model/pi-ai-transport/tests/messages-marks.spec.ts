import { describe, expect, it } from 'vitest'
import type { LlmModelRequest, WirePrefix } from '@omne-harness/model-contract'
import { bindMessages } from '../src/messages/index.ts'
import { cacheMarks, type MarkLayout } from '../src/messages/marks.ts'
import { continuedMarks, wireBlocks, withCarried, type WireBlocks } from '../src/wire-prefix.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  message,
  supplierOf,
  testMeter,
  textBlock,
  tool,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'

const user = (parts: number) => ({ role: 'user', parts })
const assistant = { role: 'assistant', parts: 1 }
const layout = (turns: MarkLayout['turns']): MarkLayout => ({ tools: 1, system: 1, turns })

describe('the marks of a Messages request', () => {
  it('are the end of the request, the end of the system and the end of the tools for a first request', () => {
    expect(cacheMarks(layout([user(3)]), null, 'expected')).toEqual([5, 2, 1])
    expect(cacheMarks({ tools: 0, system: 0, turns: [user(3)] }, null, 'expected')).toEqual([3])
  })

  it('add the end of the request before once a mark at the end would not reach it', () => {
    expect(cacheMarks(layout([user(2), assistant, user(14)]), null, 'expected')).toEqual([19, 2, 1])
    expect(cacheMarks(layout([user(2), assistant, user(15)]), null, 'expected')).toEqual([
      20, 4, 2, 1,
    ])
  })

  it('stand on the last live mark the request still begins with once its history was rewritten', () => {
    const rewritten = { extends: false, held: [1, 2, 6, 9] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), rewritten, 'expected')).toEqual([
      12, 2, 9, 1,
    ])
    // A request that begins with all of the one before needs no anchor: its end reads it.
    const extended = { extends: true, held: [1, 2, 6, 9] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), extended, 'expected')).toEqual([
      12, 2, 1,
    ])
  })

  it('give up the tools first, then the anchor, when there are more than four', () => {
    const rewritten = { extends: false, held: [9] }
    expect(cacheMarks(layout([user(4), assistant, user(16)]), rewritten, 'expected')).toEqual([
      23, 6, 2, 9,
    ])
  })

  it('write nothing for a request with no follow-up: only the live positions it still begins with', () => {
    expect(cacheMarks(layout([user(4), assistant, user(5)]), null, 'none')).toEqual([])
    const extended = { extends: true, held: [1, 2, 6] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), extended, 'none')).toEqual([2, 6, 1])
    const lapsed = { extends: true, held: [6] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), lapsed, 'none')).toEqual([6])
  })
})

// The upstream as measured on 2026-12-07: a mark finds the longest live entry ending within the 20 positions up
// to it; a mark inside the part read makes an entry there; a read renews every entry it passes.
const REACH = 20
const LIFETIME = 300

type Upstream = Map<string, number>

function send(upstream: Upstream, wire: WireBlocks, marks: readonly number[], now: number) {
  const live = (at: number) => (upstream.get(wire.digestAt(at) ?? '') ?? -1) > now
  const best = Array.from({ length: wire.summary.blocks }, (_, index) => index + 1)
    .filter(live)
    .reduce((most, at) => Math.max(most, at), 0)
  const found = (mark: number) => {
    for (let at = mark; at > Math.max(0, mark - REACH); at -= 1) if (live(at)) return at
    return 0
  }
  const read = marks.reduce((most, mark) => Math.max(most, found(mark)), 0)
  for (let at = 1; at <= read; at += 1)
    if (live(at)) upstream.set(wire.digestAt(at) ?? '', now + LIFETIME)
  for (const mark of marks) upstream.set(wire.digestAt(mark) ?? '', now + LIFETIME)
  return { read, best }
}

const RECORD = messagesRecord({
  wire: { ...messagesRecord().wire, cache: { kind: 'explicit', ttl: '5m' } },
})
const BINDING = bindMessages({
  record: RECORD,
  supplier: supplierOf(RECORD),
  meter: testMeter(RECORD, engineProbe()),
  limits: LIMITS,
  release: async () => {},
})

type Chain = {
  system: string
  turns: { role: 'user' | 'assistant'; parts: string[] }[]
  next: number
}

function requestOf(chain: Chain): LlmModelRequest {
  const messages = chain.turns.map((turn, index) =>
    message(
      `${turn.role[0] ?? 'x'}${String(index)}x${turn.parts[0] ?? ''}`,
      turn.role,
      turn.parts.map(id => textBlock(id, `block ${id}`)),
    ),
  )
  return fixedRequest(RECORD, {
    system: [textBlock('system', chain.system)],
    tools: [tool('lookup')],
    messages,
  })
}

type Step = Readonly<{
  read: number
  best: number
  sharesSystem: boolean
  gap: number
  system: number
}>
type Shape = Readonly<{ system: number; length: number; previousEnd: number }>

/** One chain sent again and again through the real Messages encoding, with growth, rewrites and waits. */
function run(seed: number, broken: (marks: readonly number[], shape: Shape) => readonly number[]) {
  let draw = seed
  const next = (below: number) => {
    draw = (Math.imul(draw, 1664525) + 1013904223) >>> 0
    return draw % below
  }
  const fresh = (chain: Chain) => `b${String((chain.next += 1))}`
  const chain: Chain = { system: 'sys 0', turns: [{ role: 'user', parts: ['b0'] }], next: 0 }
  const upstream: Upstream = new Map()
  const steps: Step[] = []
  let previous: Readonly<{ prefix: WirePrefix; sentAt: string }> | null = null
  let now = 0
  let lastAt = 0
  for (let index = 0; index < 24; index += 1) {
    const request = requestOf(chain)
    const sentAt = new Date(now * 1000).toISOString()
    const continued = previous === null ? undefined : { kind: 'known' as const, ...previous }
    const carried = continuedMarks(continued, now * 1000)
    const encoded = BINDING.encode({
      request,
      media: [],
      declaration: request.declarations[0],
      resent: [],
      ...(carried === undefined ? {} : { continued: carried }),
    })
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
    const wire = wireBlocks(encoded.ok.body)
    if (wire === null) throw new Error('no blocks')
    const system = wire.summary.system.blocks
    const shape = { system, length: wire.summary.blocks, previousEnd: previous?.prefix.blocks ?? 0 }
    const marks = broken(
      wire.summary.marks.map(mark => mark.at),
      shape,
    )
    const sharesSystem =
      previous !== null &&
      wire.digestAt(previous.prefix.system.blocks) === previous.prefix.system.digest
    const { read, best } = send(upstream, wire, marks, now)
    steps.push({ read, best, sharesSystem, gap: now - lastAt, system })
    previous = { prefix: withCarried(wire.summary, carried?.live ?? [], wire), sentAt }
    lastAt = now
    // What happens before the next request: the reply and new input, a rewrite, or a wait.
    const event = next(10)
    if (event < 6) {
      chain.turns.push({ role: 'assistant', parts: [fresh(chain)] })
      chain.turns.push({
        role: 'user',
        parts: Array.from({ length: 1 + next(20) }, () => fresh(chain)),
      })
    } else if (event < 8) {
      // One block inside the history changes and the rest stays: an image cut or a dropped reasoning state.
      const turn = chain.turns[next(chain.turns.length)]
      if (turn !== undefined) turn.parts[next(turn.parts.length)] = fresh(chain)
      chain.turns.push(
        { role: 'assistant', parts: [fresh(chain)] },
        { role: 'user', parts: [fresh(chain)] },
      )
    } else if (event < 9) {
      chain.system = `sys ${String(chain.next)}`
      chain.turns.push(
        { role: 'assistant', parts: [fresh(chain)] },
        { role: 'user', parts: [fresh(chain)] },
      )
    } else {
      chain.turns.push(
        { role: 'assistant', parts: [fresh(chain)] },
        { role: 'user', parts: [fresh(chain)] },
      )
    }
    now += next(4) === 0 ? 200 + next(300) : next(60)
  }
  return steps
}

/** The four properties of the cache mark model, each a list of the steps that break it. */
function breaches(steps: readonly Step[]) {
  return {
    readsTheBest: steps.filter(step => step.read !== step.best),
    staticSurvives: steps.filter(
      step => step.sharesSystem && step.gap < LIFETIME && step.read < step.system,
    ),
  }
}

describe('the marks of a chain, against an upstream with the measured semantics', () => {
  const seeds = Array.from({ length: 60 }, (_, index) => 2096 + index)

  it('read the longest live entry every time, and keep the tools and the system read', () => {
    const all = seeds.map(seed => breaches(run(seed, marks => marks)))
    console.log(`cache marks: ${String(seeds.length)} chains of 24 requests`)
    expect(all.flatMap(found => found.readsTheBest)).toEqual([])
    expect(all.flatMap(found => found.staticSurvives)).toEqual([])
  })

  it('miss the longest live entry after a rewrite once the anchor is taken away', () => {
    // Without the anchor a request keeps only its end, the end before it, the system and the tools.
    const noAnchor = (marks: readonly number[], shape: Shape) =>
      marks.filter(at => at === shape.length || at <= shape.system || at === shape.previousEnd)
    const all = seeds.map(seed => breaches(run(seed, noAnchor)))
    const missed = all.flatMap(found => found.readsTheBest)
    console.log(`without the anchor: ${String(missed.length)} requests read less than the best`)
    expect(missed.length).toBeGreaterThan(0)
  })
})
