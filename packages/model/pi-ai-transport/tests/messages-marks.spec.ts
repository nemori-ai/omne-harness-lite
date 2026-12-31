import { describe, expect, it } from 'vitest'
import type { LlmModelRequest, WirePrefix } from '@omne-harness/model-contract'
import { writeJsonText } from '@omne-harness/json-text'
import { bindMessages } from '../src/messages/index.ts'
import { cacheMarks, type MarkLayout } from '../src/messages/marks.ts'
import { createUpstreamCache, type UpstreamCache } from '../src/simulated.ts'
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

  it('is the end of the opening alone for a request of which only the opening comes again', () => {
    expect(cacheMarks(layout([user(4), user(2)]), null, 'opening')).toEqual([6])
    expect(cacheMarks(layout([user(2)]), null, 'opening')).toEqual([2])
    expect(cacheMarks({ tools: 0, system: 0, turns: [user(3), user(1)] }, null, 'opening')).toEqual(
      [3],
    )
    expect(cacheMarks({ tools: 0, system: 0, turns: [user(3)] }, null, 'opening')).toEqual([])
  })

  it('write nothing for a request with no follow-up: only the live positions it still begins with', () => {
    expect(cacheMarks(layout([user(4), assistant, user(5)]), null, 'none')).toEqual([])
    const extended = { extends: true, held: [1, 2, 6] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), extended, 'none')).toEqual([2, 6, 1])
    const lapsed = { extends: true, held: [6] }
    expect(cacheMarks(layout([user(4), assistant, user(5)]), lapsed, 'none')).toEqual([6])
  })
})

const LIFETIME = 300

/** The shared simulation of the upstream, with every mark of the lifetime this record sets. */
function send(upstream: UpstreamCache, wire: WireBlocks, marks: readonly number[], now: number) {
  return upstream.send({
    wire,
    marks: marks.map(at => ({ at, lifetime: LIFETIME })),
    now: now * 1000,
  })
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
  const upstream = createUpstreamCache()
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
      unaccepted: [],
      ...(carried === undefined ? {} : { continued: carried }),
    })
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
    const wire = wireBlocks(encoded.ok.body, encoded.ok.systemMessages)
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

describe('several questions on one opening', () => {
  /** Each question a chain of its own, sent in turn through the real Messages encoding. */
  function ask(followUp: 'opening' | 'none') {
    const upstream = createUpstreamCache()
    return ['a', 'b', 'c'].map((own, index) => {
      const asked = fixedRequest(RECORD, {
        system: [textBlock('system', 'be brief')],
        tools: [],
        messages: [
          message('sharedx', 'user', [textBlock('s1', 'the script'), textBlock('s2', 'the cast')]),
          message(`own${own}x`, 'user', [textBlock(`q${own}`, `question ${own}`)]),
        ],
      })
      const request: LlmModelRequest = { ...asked, chain: { followUp, change: 'none' } }
      const encoded = BINDING.encode({
        request,
        media: [],
        declaration: request.declarations[0],
        unaccepted: [],
      })
      if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
      const wire = wireBlocks(encoded.ok.body, encoded.ok.systemMessages)
      if (wire === null) throw new Error('no blocks')
      const marks = wire.summary.marks.map(mark => mark.at)
      const { read, written } = send(upstream, wire, marks, index)
      return { read, written: written.map(mark => mark.at), text: writeJsonText(encoded.ok.body) }
    })
  }

  it('write the opening once and read it after, and never write what is its own', () => {
    expect(ask('opening').map(({ read, written }) => [read, written])).toEqual([
      [0, [3]],
      [3, []],
      [3, []],
    ])
  })

  it('write nothing when no more are said to come', () => {
    const asked = ask('none')
    expect(asked.map(({ read, written }) => [read, written])).toEqual([
      [0, []],
      [0, []],
      [0, []],
    ])
    expect(asked[0]?.text).not.toContain('cache_control')
  })
})

describe('the marks a request carries from the one it continues', () => {
  const digest = (at: number) => String(at).padStart(64, '0')
  const placed = (at: number, lifetime: string | null = '300') => ({
    at,
    digest: digest(at),
    lifetime,
  })
  const PREFIX: WirePrefix = {
    blocks: 12,
    whole: digest(12),
    tools: { blocks: 1, digest: digest(1) },
    system: { blocks: 2, digest: digest(2) },
    marks: [placed(2), placed(5, null), placed(7, '3600')],
    bytes: '1200',
  }
  const SENT = '2026-12-08T00:00:00.000Z'
  const at = (seconds: number) => Date.parse(SENT) + seconds * 1000

  it('are the marks of a known request whose lifetime has not run out, an unread lifetime never', () => {
    const known = { kind: 'known' as const, prefix: PREFIX, sentAt: SENT }
    expect(continuedMarks(known, at(299))?.live).toEqual([placed(2), placed(7, '3600')])
    expect(continuedMarks(known, at(300))?.live).toEqual([placed(7, '3600')])
    expect(continuedMarks(known, at(3600))?.live).toEqual([])
    expect(continuedMarks({ kind: 'unreadable' }, at(0))).toBeUndefined()
    expect(continuedMarks(undefined, at(0))).toBeUndefined()
  })

  const blocks = (same: (at: number) => boolean): WireBlocks => ({
    summary: PREFIX,
    opening: PREFIX.system,
    digestAt: position => (same(position) ? digest(position) : 'f'.repeat(64)),
    bytesAt: () => '0',
  })
  const own: WirePrefix = { ...PREFIX, marks: [placed(9)] }

  it('keep, in order of position, those the request still begins with and has no mark of its own at', () => {
    const carried = [placed(6), placed(3), placed(9, '3600'), placed(4)]
    const kept = withCarried(
      own,
      carried,
      blocks(position => position !== 4),
    )
    expect(kept.marks).toEqual([placed(3), placed(6), placed(9)])
  })

  it('keep no more than the last sixteen by position', () => {
    const carried = Array.from({ length: 20 }, (_, index) => placed(index + 10))
    const kept = withCarried(
      own,
      carried,
      blocks(() => true),
    )
    expect(kept.marks.map(mark => mark.at)).toEqual(
      Array.from({ length: 16 }, (_, index) => index + 14),
    )
  })

  it('stand only on held marks inside the history, the end of the request included', () => {
    const turns = layout([user(4), assistant, user(5)])
    expect(cacheMarks(turns, { extends: false, held: [1, 2, 30] }, 'expected')).toEqual([12, 2, 1])
    expect(cacheMarks(turns, { extends: true, held: [12] }, 'none')).toEqual([12])
  })

  it('mark nothing at the start of an empty request, nor the end before when nothing was answered', () => {
    expect(cacheMarks({ tools: 0, system: 0, turns: [] }, null, 'expected')).toEqual([])
    expect(cacheMarks({ tools: 0, system: 0, turns: [user(20)] }, null, 'expected')).toEqual([20])
  })
})
