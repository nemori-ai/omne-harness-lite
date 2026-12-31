import type { JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding } from '../src/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import { bindResponses } from '../src/responses/index.ts'
import { relate, wireBlocks, type WireBlocks } from '../src/wire-prefix.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  message,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
  tool,
  type RequestParts,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'
import { responsesRecord } from './support/responses-record.ts'

const MARKED = messagesRecord({
  wire: { ...messagesRecord().wire, cache: { kind: 'explicit', ttl: '1h' } },
})
// A reminder goes out here in the role of the system prompt, as on most of the models.
const CHAT = testRecord({
  wire: { ...testRecord().wire, roles: { instruction: 'developer', reminder: 'developer' } },
})
const release = async (): Promise<void> => {}
const probe = engineProbe()
const ENGINES: readonly (readonly [string, PiChatBinding, Parameters<typeof fixedRequest>[0]])[] = [
  [
    'messages',
    bindMessages({
      record: MARKED,
      supplier: supplierOf(MARKED),
      meter: testMeter(MARKED, probe),
      limits: LIMITS,
      release,
    }),
    MARKED,
  ],
  [
    'chat completions',
    bindChatCompletions({
      record: CHAT,
      supplier: supplierOf(CHAT),
      hooks: testHooks(probe),
      meter: testMeter(CHAT, probe),
      limits: LIMITS,
      release,
    }),
    CHAT,
  ],
  [
    'responses',
    bindResponses({
      record: responsesRecord(),
      supplier: supplierOf(responsesRecord()),
      meter: testMeter(responsesRecord(), probe),
      limits: LIMITS,
      release,
    }),
    responsesRecord(),
  ],
]

function encodedOf(engine: (typeof ENGINES)[number], parts: RequestParts) {
  const request = fixedRequest(engine[2], parts)
  const encoded = engine[1].encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(`encode failed: ${JSON.stringify(encoded.failure)}`)
  return encoded.ok
}

function wireOf(engine: (typeof ENGINES)[number], parts: RequestParts): WireBlocks {
  const { body, systemMessages } = encodedOf(engine, parts)
  const wire = wireBlocks(body, systemMessages)
  if (wire === null) throw new Error('a chat request has blocks')
  return wire
}

const known = (wire: WireBlocks) => ({ kind: 'known' as const, prefix: wire.summary, sentAt: null })
const user = (id: string, ...texts: readonly string[]) =>
  message(
    id,
    'user',
    texts.map((text, index) => textBlock(`${id}-${String(index)}`, text)),
  )
const answer = (id: string, text: string) => message(id, 'assistant', [textBlock(`${id}-0`, text)])
const SYSTEM = [textBlock('s1', 'be brief')]
const TOOLS = [tool('lookup'), tool('write')]
const FIRST = { system: SYSTEM, tools: TOOLS, messages: [user('u1', 'one', 'two')] }
const SECOND = [...FIRST.messages, answer('a1', 'an answer'), user('u2', 'three')]

describe.each(ENGINES)('the wire prefix of a %s request', (...engine) => {
  it('counts the tool declarations, then the system blocks, then each content block', () => {
    const { summary } = wireOf(engine, FIRST)
    expect(summary.tools.blocks).toBe(2)
    expect(summary.system.blocks).toBe(3)
    expect(summary.blocks).toBeGreaterThan(3)
    expect(Number(summary.bytes)).toBeGreaterThan(0)
  })

  it('ends its opening after the first of several messages, or after the system when there is one alone', () => {
    const [u1] = FIRST.messages
    const asked = (question: string, ...shared: readonly string[]) =>
      wireOf(engine, { ...FIRST, messages: [user('u1', ...shared), user('u2', question)] })
    const one = asked('three', 'one', 'two')
    expect(asked('four', 'one', 'two').opening).toEqual(one.opening)
    expect(one.opening.digest).toBe(one.digestAt(one.opening.blocks))
    expect(one.opening).not.toEqual(one.summary.system)
    expect(asked('three', 'one', 'other').opening.digest).not.toBe(one.opening.digest)
    expect(one.opening.blocks).toBe(one.summary.blocks - 1)
    const alone = wireOf(engine, { ...FIRST, messages: u1 === undefined ? [] : [u1] })
    expect(alone.opening).toEqual(alone.summary.system)
  })

  it('is continued by a request that adds messages, wherever the cache marks lie', () => {
    const first = wireOf(engine, FIRST)
    const second = wireOf(engine, { ...FIRST, messages: SECOND })
    expect(second.digestAt(first.summary.blocks)).toBe(first.summary.whole)
    expect(relate(known(first), second)).toEqual({ kind: 'extends' })
  })

  it('leaves the request before it in the layer that changed, and keeps what lies before', () => {
    const first = wireOf(engine, { ...FIRST, messages: SECOND })
    const from = (parts: RequestParts) => relate(known(first), wireOf(engine, parts))
    expect(from({ ...FIRST, tools: [tool('lookup'), tool('other')], messages: SECOND })).toEqual({
      kind: 'diverges',
      layer: 'tools',
      kept: 0,
      keptBytes: '0',
    })
    expect(
      from({ ...FIRST, system: [textBlock('s1', 'be long')], messages: SECOND }),
    ).toMatchObject({ kind: 'diverges', layer: 'system', kept: 2 })
    const rewritten = [user('u1', 'one', 'changed'), ...SECOND.slice(1)]
    expect(from({ ...FIRST, messages: rewritten })).toMatchObject({
      kind: 'diverges',
      layer: 'history',
      kept: 3,
    })
  })

  it('counts a reminder at the head of the history as history, whatever role it goes out in', () => {
    const reminded = (text: string, parts: RequestParts = FIRST) =>
      wireOf(engine, {
        ...parts,
        messages: [message('r1', 'system_reminder', [textBlock('r1-0', text)]), ...SECOND],
      })
    const before = reminded('the plan so far')
    const after = reminded('the plan after a compaction')
    expect(before.summary.system).toEqual(wireOf(engine, FIRST).summary.system)
    expect(relate(known(before), after)).toMatchObject({
      kind: 'diverges',
      layer: 'history',
      kept: before.summary.system.blocks,
    })
    const bare = reminded('the plan so far', { ...FIRST, system: [] })
    expect(bare.summary.system).toEqual(bare.summary.tools)
  })

  it('has a fingerprint whose size does not grow with the history', () => {
    const long = Array.from({ length: 201 }, (_, index) =>
      index % 2 === 0
        ? user(`lu${String(index)}`, `ask ${String(index)}`)
        : answer(`la${String(index)}`, `reply ${String(index)}`),
    )
    const short = JSON.stringify(wireOf(engine, FIRST).summary).length
    const grown = JSON.stringify(wireOf(engine, { ...FIRST, messages: long }).summary).length
    expect(grown - short).toBeLessThan(400)
  })
})

describe('the wire prefix', () => {
  it('reads the cache marks from the body and does not count them as content', () => {
    const [messages] = ENGINES
    if (messages === undefined) throw new Error('no engine')
    const { summary } = wireOf(messages, FIRST)
    expect(summary.marks).toEqual([
      { at: 2, digest: summary.tools.digest, lifetime: '3600' },
      { at: 3, digest: summary.system.digest, lifetime: '3600' },
      { at: 5, digest: summary.whole, lifetime: '3600' },
    ])
  })

  it('treats a first request, and one whose predecessor could not be read, as first', () => {
    const [messages] = ENGINES
    if (messages === undefined) throw new Error('no engine')
    const wire = wireOf(messages, FIRST)
    expect(relate(undefined, wire)).toEqual({ kind: 'first', why: 'declared' })
    expect(relate({ kind: 'none' }, wire)).toEqual({ kind: 'first', why: 'declared' })
    expect(relate({ kind: 'unreadable' }, wire)).toEqual({ kind: 'first', why: 'unreadable' })
  })

  it('keeps the history up to the last mark of the request before it that still holds', () => {
    const [messages] = ENGINES
    if (messages === undefined) throw new Error('no engine')
    const first = wireOf(messages, FIRST)
    const grown = [...FIRST.messages, answer('a1', 'changed'), user('u2', 'three')]
    const second = wireOf(messages, { ...FIRST, messages: grown })
    const third = wireOf(messages, {
      ...FIRST,
      messages: [...FIRST.messages, answer('a1', 'again'), user('u2', 'three')],
    })
    // The second request marked its end; the third leaves it after the first user turn, where no mark of it lies.
    expect(relate(known(second), third)).toEqual({
      kind: 'diverges',
      layer: 'history',
      kept: 3,
      keptBytes: second.bytesAt(3),
    })
    expect(relate(known(first), second)).toEqual({ kind: 'extends' })
  })

  it('has no blocks for a body that carries no conversation', () => {
    expect(wireBlocks({ kind: 'object', entries: [] }, 0)).toBeNull()
  })
})

describe('the cost of a wire prefix', () => {
  const text = (value: string): JsonValue => ({ kind: 'string', value })
  const object = (members: Readonly<Record<string, JsonValue>>): JsonValue => ({
    kind: 'object',
    entries: Object.entries(members).map(([key, value]) => ({ key, value })),
  })
  /** A body of user turns whose parts are 64 KiB of text each. */
  function bodyOfSize(parts: number): JsonValue {
    const part = object({ type: text('text'), text: text('x'.repeat(64 * 1024)) })
    const turn = object({
      role: text('user'),
      content: { kind: 'array', items: Array.from({ length: 16 }, () => part) },
    })
    return object({
      messages: { kind: 'array', items: Array.from({ length: parts / 16 }, () => turn) },
    })
  }
  function fastest(body: JsonValue): number {
    let best = Number.POSITIVE_INFINITY
    for (let round = 0; round < 3; round += 1) {
      const from = performance.now()
      wireBlocks(body, 0)
      best = Math.min(best, performance.now() - from)
    }
    return best
  }

  // Slow: it hashes 36 MiB and reads the wall clock, which a loaded machine or an instrumented build stretches.
  it('grows with the bytes of the request and no faster', { tags: ['slow'] }, () => {
    const small = bodyOfSize(64)
    const large = bodyOfSize(512)
    expect(Number(wireBlocks(small, 0)?.summary.bytes)).toBeGreaterThan(4 * 1024 * 1024)
    expect(Number(wireBlocks(large, 0)?.summary.bytes)).toBeGreaterThan(32 * 1024 * 1024)
    const four = fastest(small)
    const thirtyTwo = fastest(large)
    console.log(`wire prefix: 4 MiB in ${four.toFixed(1)} ms, 32 MiB in ${thirtyTwo.toFixed(1)} ms`)
    // One pass over the bytes: eight times the bytes takes far less than eight times eight times as long.
    expect(thirtyTwo).toBeLessThan(32 * four)
  })
})
