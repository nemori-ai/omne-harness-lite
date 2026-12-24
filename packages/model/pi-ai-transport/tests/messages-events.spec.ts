import type { ModelFault } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import type { PiProtocolFrame, PiResponseDecoder } from '../src/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import { readThinking, sealThinking } from '../src/messages/reasoning.ts'
import type { ReplyBudget } from '../src/reply-budget.ts'
import { blockId, jsonTree } from './support/json-tree.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testMeter,
  tool,
} from './support/chat-record.ts'
import { frame, messagesRecord } from './support/messages-record.ts'

const RECORD = messagesRecord({ serving: { order: ['upstream'], reports: ['Lab'] } })

const BUDGET: ReplyBudget = { outputTokens: 32_768, bufferBytes: 262_144 }

function decoder(budget = BUDGET): PiResponseDecoder {
  return bindMessages({
    record: RECORD,
    supplier: supplierOf(RECORD),
    meter: testMeter(RECORD, engineProbe()),
    limits: LIMITS,
    release: async () => {},
  }).createDecoder({
    request: fixedRequest(RECORD, { tools: [tool('lookup')] }),
    accounting: {
      place: 'gateway',
      costUnit: 'credit',
      generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
    },
    budget,
  })
}

const DROPPED = 'dropped'

function run(
  frames: readonly (PiProtocolFrame | typeof DROPPED)[],
  options: Readonly<{ budget?: ReplyBudget; end?: boolean }> = {},
): Readonly<{ facts: readonly TransportFact[]; fault: ModelFault | null }> {
  const decoding = decoder(options.budget)
  const facts: TransportFact[] = []
  for (const item of frames) {
    const accepted = item === DROPPED ? decoding.frameDropped?.() : decoding.accept(item)
    if (accepted === undefined) throw new Error('the decoder takes no dropped frame')
    if (!('ok' in accepted)) return { facts, fault: accepted.failure }
    facts.push(...accepted.ok)
  }
  if (options.end === false) return { facts, fault: null }
  const ended = decoding.end()
  if (!('ok' in ended)) return { facts, fault: ended.failure }
  return { facts: [...facts, ...ended.ok], fault: null }
}

const protocol = (diagnostic: string) => ({
  cause: 'upstream-protocol',
  diagnostic,
  upstreamStatus: null,
})

const START = frame({
  type: 'message_start',
  message: {
    provider: 'Lab',
    usage: { input_tokens: 7, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 },
  },
})
const block = (index: number, content_block: object) =>
  frame({ type: 'content_block_start', index, content_block })
const delta = (index: number, value: object) =>
  frame({ type: 'content_block_delta', index, delta: value })
const stop = (index: number) => frame({ type: 'content_block_stop', index })
const finish = (stop_reason: string | null, usage: object = { output_tokens: 5 }) =>
  frame({ type: 'message_delta', delta: { stop_reason }, usage })

describe('the facts of a stream, in order', () => {
  it('opens each shown block with its kind, numbers the blocks in order, and seals them at the finish', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'redacted_thinking', data: 'cipher' }),
      stop(0),
      block(1, { type: 'thinking', thinking: 'a', signature: '' }),
      delta(1, { type: 'thinking_delta', thinking: 'b' }),
      delta(1, { type: 'signature_delta', signature: 'sig' }),
      stop(1),
      block(2, { type: 'text', text: '' }),
      delta(2, { type: 'text_delta', text: 'hi' }),
      delta(2, { type: 'text_delta', text: '' }),
      stop(2),
      block(3, { type: 'tool_use', id: 'toolu_1', name: 'lookup', input: {} }),
      delta(3, { type: 'input_json_delta', partial_json: '{"q":' }),
      delta(3, { type: 'input_json_delta', partial_json: '"x"}' }),
      stop(3),
      finish('tool_use'),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    const opening = facts.filter(fact => fact.kind !== 'block-seal')
    expect(opening.slice(0, 7)).toEqual([
      { kind: 'block-open', index: '0', mode: 'append', content: 'thinking' },
      { kind: 'block-delta', index: '0', delta: 'a' },
      { kind: 'block-delta', index: '0', delta: 'b' },
      { kind: 'block-open', index: '1', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '1', delta: 'hi' },
      { kind: 'block-open', index: '2', mode: 'append', content: 'tool-arguments', tool: 'lookup' },
      { kind: 'block-delta', index: '2', delta: '{"q":' },
    ])
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact] : []))
    expect(seals.map(fact => [fact.index, fact.block.kind])).toEqual([
      ['0', 'thinking'],
      ['1', 'text'],
      ['2', 'tool_call'],
      ['3', 'reasoning_state'],
    ])
    const state = seals[3]?.block
    if (state?.kind !== 'reasoning_state') throw new Error('state')
    expect(state.payload).toEqual(
      jsonTree(
        '[{"data":"cipher","type":"redacted_thinking"},{"signature":"sig","thinking":{"block":"b0","start":0,"end":2},"type":"thinking"}]',
      ),
    )
    expect(readThinking(state.payload, [{ id: blockId('b0'), text: 'ab' }])).toEqual([
      { type: 'redacted_thinking', data: 'cipher' },
      { type: 'thinking', thinking: 'ab', signature: 'sig' },
    ])
    expect(facts.at(-2)).toMatchObject({
      kind: 'account',
      value: {
        usage: [
          { name: 'input', lexeme: '7' },
          { name: 'output', lexeme: '5' },
          { name: 'cache-read', lexeme: '3' },
          { name: 'cache-write', lexeme: '2' },
          { name: 'reasoning', state: 'unknown' },
        ],
        cost: [{ state: 'unknown', unit: 'credit', source: 'billable' }],
        place: 'gateway/Lab',
        trimmed: { state: 'unknown', unit: 'token' },
        duration: { state: 'unknown' },
        revision: '1',
      },
    })
  })

  it('shows unsigned thinking but leaves it out of the reasoning state', () => {
    const { facts } = run([
      START,
      block(0, { type: 'thinking', thinking: 'plan', signature: '' }),
      stop(0),
      block(1, { type: 'text', text: 'done' }),
      stop(1),
      finish('end_turn'),
    ])
    const kinds = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))
    expect(kinds).toEqual(['thinking', 'text'])
  })

  it('reports an upstream transformation once however often it is repeated', () => {
    const transformation = { type: 'thinking_dropped', path: 'messages.1.content.0', reason: 'x' }
    const { facts } = run([
      frame({
        type: 'message_start',
        message: { provider: 'Lab', usage: {}, input_transformations: [transformation] },
      }),
      block(0, { type: 'text', text: 'a' }),
      stop(0),
      frame({
        type: 'message_delta',
        delta: { stop_reason: 'end_turn' },
        usage: {},
        input_transformations: [transformation],
      }),
    ])
    expect(facts.filter(fact => fact.kind === 'diagnostic')).toHaveLength(1)
  })

  it('names an unknown cost as unknown rather than leaving it out', () => {
    const { facts } = run([
      START,
      block(0, { type: 'text', text: 'a' }),
      stop(0),
      finish('end_turn', { output_tokens: 1, cost: -1 }),
    ])
    expect(facts.find(fact => fact.kind === 'account')).toMatchObject({
      value: { cost: [{ state: 'unknown', unit: 'credit', source: 'billable' }] },
    })
    const { facts: priced } = run([
      START,
      block(0, { type: 'text', text: 'a' }),
      stop(0),
      finish('end_turn', { output_tokens: 1, cost: 1e-7 }),
    ])
    expect(priced.find(fact => fact.kind === 'account')).toMatchObject({
      value: {
        cost: [{ state: 'known', lexeme: '0.0000001', unit: 'credit', source: 'billable' }],
      },
    })
  })
})

describe('what the decoder refuses', () => {
  const text0 = [block(0, { type: 'text', text: '' })]
  it.each([
    ['a second start', [START, START], 'message-restarted'],
    [
      'a start that names no provider',
      [frame({ type: 'message_start', message: { usage: {} } })],
      'serving-not-reported',
    ],
    [
      'a block opened over an open one',
      [START, ...text0, block(1, { type: 'text', text: '' })],
      'block-out-of-order',
    ],
    [
      'a delta for another index',
      [START, ...text0, delta(1, { type: 'text_delta', text: 'x' })],
      'delta-out-of-place',
    ],
    [
      'a delta with no open block',
      [START, delta(0, { type: 'text_delta', text: 'x' })],
      'delta-out-of-place',
    ],
    [
      'a signature on text',
      [START, ...text0, delta(0, { type: 'signature_delta', signature: 's' })],
      'delta-out-of-place',
    ],
    [
      'tool arguments on text',
      [START, ...text0, delta(0, { type: 'input_json_delta', partial_json: '{}' })],
      'delta-out-of-place',
    ],
    [
      'text on thinking',
      [
        START,
        block(0, { type: 'thinking', thinking: '', signature: '' }),
        delta(0, { type: 'text_delta', text: 'x' }),
      ],
      'delta-out-of-place',
    ],
    ['a stop for another index', [START, ...text0, stop(1)], 'stop-out-of-place'],
    ['a stop with no open block', [START, stop(0)], 'stop-out-of-place'],
    [
      'a stop event before the finish',
      [START, frame({ type: 'message_stop' })],
      'stop-before-finish',
    ],
    [
      'a finish without a reason',
      [START, ...text0, stop(0), finish(null)],
      'finish-without-reason',
    ],
    [
      'a second stop event',
      [
        START,
        ...text0,
        stop(0),
        finish('end_turn'),
        frame({ type: 'message_stop' }),
        frame({ type: 'message_stop' }),
      ],
      'content-after-finish',
    ],
    ['an end marker frame', [{ kind: 'end-marker' } as const], 'unexpected-end-marker'],
  ] as const)('refuses %s', (_case, frames, diagnostic) => {
    expect(run(frames as readonly PiProtocolFrame[]).fault).toEqual(protocol(diagnostic))
  })

  it('gives a call whose arguments are not JSON as the text it came with', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'tool_use', id: 't', name: 'lookup' }),
      delta(0, { type: 'input_json_delta', partial_json: '{' }),
      stop(0),
      finish('tool_use'),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    expect(facts.filter(fact => fact.kind === 'block-seal')).toMatchObject([
      { block: { kind: 'tool_call_unparsed', callId: 't', name: 'lookup', raw: '{' } },
    ])
  })

  it('refuses a frame after the decoder ended, and a second end', () => {
    const decoding = decoder()
    for (const item of [START, block(0, { type: 'text', text: 'a' }), stop(0), finish('end_turn')])
      decoding.accept(item)
    expect('ok' in decoding.end()).toBe(true)
    expect(decoding.accept(START)).toEqual({ failure: protocol('frame-after-end') })
    expect(decoding.end()).toEqual({ failure: protocol('decoder-already-ended') })
  })

  it('truncates the reply where its buffer budget runs out, keeps what fit, and reads the rest for its usage', () => {
    const { facts, fault } = run(
      [
        START,
        block(0, { type: 'thinking', thinking: '', signature: '' }),
        delta(0, { type: 'thinking_delta', thinking: 'ab' }),
        delta(0, { type: 'signature_delta', signature: 's' }),
        stop(0),
        block(1, { type: 'text', text: '' }),
        delta(1, { type: 'text_delta', text: 'hé' + 'x'.repeat(150) }),
        delta(1, { type: 'text_delta', text: 'more' }),
        stop(1),
        finish('end_turn', { output_tokens: 9 }),
        frame({ type: 'message_stop' }),
      ],
      { budget: { outputTokens: 1, bufferBytes: 128 } },
    )
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals.map(block => [block.kind, 'text' in block ? block.text : null])).toEqual([
      ['thinking', 'ab'],
      ['text', 'hé' + 'x'.repeat(122)],
      ['reasoning_state', null],
    ])
    expect(facts.at(-2)).toMatchObject({
      kind: 'account',
      value: {
        usage: expect.arrayContaining([
          { name: 'output', state: 'known', lexeme: '9', unit: 'token' },
        ]),
      },
    })
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
    })
  })

  it('truncates at a dropped frame: keeps what came before it, and reads the rest for its usage', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'thinking', thinking: '', signature: '' }),
      delta(0, { type: 'thinking_delta', thinking: 'ab' }),
      delta(0, { type: 'signature_delta', signature: 's' }),
      stop(0),
      block(1, { type: 'text', text: '' }),
      delta(1, { type: 'text_delta', text: 'hello' }),
      DROPPED,
      delta(1, { type: 'text_delta', text: 'more' }),
      stop(1),
      finish('end_turn', { output_tokens: 9 }),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals.map(block => [block.kind, 'text' in block ? block.text : null])).toEqual([
      ['thinking', 'ab'],
      ['text', 'hello'],
      ['reasoning_state', null],
    ])
    expect(facts.at(-2)).toMatchObject({
      kind: 'account',
      value: {
        usage: expect.arrayContaining([
          { name: 'output', state: 'known', lexeme: '9', unit: 'token' },
        ]),
      },
    })
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
    })
  })

  it('leaves the thinking growing and seals no reasoning state when the dropped frame fell inside a thinking block', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'thinking', thinking: '', signature: '' }),
      delta(0, { type: 'thinking_delta', thinking: 'first' }),
      delta(0, { type: 'signature_delta', signature: 's' }),
      stop(0),
      block(1, { type: 'thinking', thinking: '', signature: '' }),
      delta(1, { type: 'thinking_delta', thinking: 'ab' }),
      DROPPED,
      DROPPED,
      finish('end_turn', { output_tokens: 9 }),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals.map(block => [block.kind, 'text' in block ? block.text : null])).toEqual([
      ['thinking', 'first'],
    ])
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
    })
  })

  it('fails as upstream-protocol at a dropped frame before the message starts or after it finished', () => {
    expect(run([DROPPED]).fault).toEqual(protocol('sse-event-too-large'))
    const after = run(
      [
        START,
        block(0, { type: 'text', text: '' }),
        delta(0, { type: 'text_delta', text: 'hi' }),
        stop(0),
        finish('end_turn', { output_tokens: 1 }),
        DROPPED,
      ],
      { end: false },
    )
    expect(after.fault).toEqual(protocol('sse-event-too-large'))
  })

  it('leaves the thinking it cut growing and seals no reasoning state when the budget runs out inside a thinking block', () => {
    const { facts } = run(
      [
        START,
        block(0, { type: 'thinking', thinking: '', signature: '' }),
        delta(0, { type: 'thinking_delta', thinking: 'abcdef' }),
        finish('end_turn'),
      ],
      { budget: { outputTokens: 1, bufferBytes: 4 } },
    )
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([])
    expect(facts.filter(fact => fact.kind === 'block-delta')).toEqual([
      { kind: 'block-delta', index: '0', delta: 'abcd' },
    ])
    expect(facts.at(-1)).toMatchObject({ termination: { truncation: 'buffer-budget' } })
  })

  it('seals the calls that closed whole when the budget runs out in a later call, not the call cut short', () => {
    const { facts, fault } = run(
      [
        START,
        block(0, { type: 'tool_use', id: 't1', name: 'lookup' }),
        delta(0, { type: 'input_json_delta', partial_json: '{"q":1}' }),
        stop(0),
        block(1, { type: 'tool_use', id: 't2', name: 'lookup' }),
        delta(1, { type: 'input_json_delta', partial_json: '{"q":' }),
        delta(1, { type: 'input_json_delta', partial_json: '"long"}' }),
      ],
      { budget: { outputTokens: 1, bufferBytes: 14 } },
    )
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([expect.objectContaining({ kind: 'tool_call', callId: 't1' })])
    expect(facts.at(-1)).toMatchObject({ termination: { truncation: 'buffer-budget' } })
  })

  it('answers an output limit with the output budget as its source, and seals only the calls that read whole', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'tool_use', id: 't1', name: 'lookup' }),
      delta(0, { type: 'input_json_delta', partial_json: '{"q":1}' }),
      stop(0),
      block(1, { type: 'tool_use', id: 't2', name: 'lookup' }),
      delta(1, { type: 'input_json_delta', partial_json: '{"q":' }),
      stop(1),
      finish('max_tokens'),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([expect.objectContaining({ kind: 'tool_call', callId: 't1' })])
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'output-budget' },
    })
  })

  it.each([
    ['nothing written', [START, finish('end_turn')], 'finish-without-content'],
    [
      'no tool call',
      [START, block(0, { type: 'text', text: 'a' }), stop(0), finish('tool_use')],
      'finish-without-tool-call',
    ],
  ] as const)('fails a completion with %s', (_case, frames, diagnostic) => {
    expect(run(frames).facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'failed', fault: protocol(diagnostic) },
    })
  })
})

describe('the reasoning state payload', () => {
  const blocks = [
    { type: 'thinking', thinking: 't', signature: 's' },
    { type: 'redacted_thinking', data: 'd' },
  ] as const

  it('keeps the text the paired thinking holds as where it lies, and reads the blocks back', () => {
    const paired = [{ id: blockId('k1'), text: 't' }]
    const residue = sealThinking(blocks, paired)
    expect(residue).toEqual(
      jsonTree(
        '[{"signature":"s","thinking":{"block":"k1","start":0,"end":1},"type":"thinking"},{"data":"d","type":"redacted_thinking"}]',
      ),
    )
    expect(readThinking(residue, paired)).toEqual(blocks)
  })

  it('keeps a text no paired thinking holds as it came, and reads the blocks back', () => {
    for (const paired of [[], [{ id: blockId('k1'), text: 'other' }]]) {
      const residue = sealThinking(blocks, paired)
      expect(residue).toEqual(
        jsonTree(
          '[{"signature":"s","thinking":"t","type":"thinking"},{"data":"d","type":"redacted_thinking"}]',
        ),
      )
      expect(readThinking(residue, paired)).toEqual(blocks)
    }
  })

  it.each([
    ['a string', '"not a list"'],
    ['a value that is not a list', '{"type":"thinking"}'],
    ['an empty list', '[]'],
    ['an item that is not an object', '["x"]'],
    ['thinking without a signature', '[{"thinking":"t","type":"thinking"}]'],
    ['thinking with an empty signature', '[{"signature":"","thinking":"t","type":"thinking"}]'],
    ['thinking without its text', '[{"signature":"s","type":"thinking"}]'],
    [
      'thinking placed in a block it does not pair with',
      '[{"signature":"s","thinking":{"block":"k2","start":0,"end":1},"type":"thinking"}]',
    ],
    [
      'thinking placed past the end of its paired text',
      '[{"signature":"s","thinking":{"block":"k1","start":0,"end":2},"type":"thinking"}]',
    ],
    ['redacted thinking without data', '[{"type":"redacted_thinking"}]'],
    ['redacted thinking with empty data', '[{"data":"","type":"redacted_thinking"}]'],
    ['a block of another type', '[{"text":"t","type":"text"}]'],
  ])('reads %s as not a payload of this engine', (_case, payload) => {
    expect(readThinking(jsonTree(payload), [{ id: blockId('k1'), text: 't' }])).toBeNull()
  })
})

describe('the buffer budget of a Messages reply, case by case', () => {
  const small = (bufferBytes: number): ReplyBudget => ({ outputTokens: 32_768, bufferBytes })
  const sealedKinds = (facts: readonly TransportFact[]) =>
    facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))
  const TRUNCATED = {
    kind: 'ended',
    termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
  }

  it('cuts the reasoning at a dropped frame inside a redacted block, and seals no reasoning state', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'thinking', thinking: '', signature: '' }),
      delta(0, { type: 'thinking_delta', thinking: 'first' }),
      delta(0, { type: 'signature_delta', signature: 's' }),
      stop(0),
      block(1, { type: 'redacted_thinking', data: 'zz' }),
      DROPPED,
      finish('end_turn', { output_tokens: 9 }),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    expect(sealedKinds(facts)).toEqual(['thinking'])
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('seals no call whose arguments had not begun when the reply was cut', () => {
    const { facts } = run([
      START,
      block(0, { type: 'tool_use', id: 't1', name: 'lookup', input: {} }),
      DROPPED,
      finish('tool_use', { output_tokens: 9 }),
      frame({ type: 'message_stop' }),
    ])
    expect(sealedKinds(facts)).toEqual([])
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('counts redacted data against the budget: data past it cuts the reply there, and what comes after is not taken', () => {
    const { facts } = run(
      [
        START,
        block(0, { type: 'text', text: '' }),
        delta(0, { type: 'text_delta', text: 'b' }),
        stop(0),
        block(1, { type: 'redacted_thinking', data: 'x'.repeat(8) }),
        stop(1),
        block(2, { type: 'text', text: '' }),
        delta(2, { type: 'text_delta', text: 'c' }),
        stop(2),
        finish('end_turn', { output_tokens: 9 }),
        frame({ type: 'message_stop' }),
      ],
      { budget: small(8) },
    )
    expect(sealedKinds(facts)).toEqual(['text'])
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('refuses a message that starts again after the reply was cut', () => {
    const { fault } = run(
      [
        START,
        block(0, { type: 'text', text: '' }),
        delta(0, { type: 'text_delta', text: 'x'.repeat(9) }),
        START,
      ],
      { budget: small(8), end: false },
    )
    expect(fault).toEqual(protocol('message-restarted'))
  })

  it('ends as truncated, sealing no reasoning state, when the state of a finished reply does not fit the budget', () => {
    const { facts, fault } = run(
      [
        START,
        block(0, { type: 'thinking', thinking: '', signature: '' }),
        delta(0, { type: 'thinking_delta', thinking: 'a' }),
        delta(0, { type: 'signature_delta', signature: 's'.repeat(50) }),
        stop(0),
        block(1, { type: 'text', text: '' }),
        delta(1, { type: 'text_delta', text: 'b' }),
        stop(1),
        finish('end_turn', { output_tokens: 9 }),
        frame({ type: 'message_stop' }),
      ],
      { budget: small(64) },
    )
    expect(fault).toBeNull()
    expect(sealedKinds(facts)).not.toContain('reasoning_state')
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })
})

describe('a dropped frame between the blocks of a Messages reply', () => {
  it('cuts the reply there: the blocks before it are sealed', () => {
    const { facts, fault } = run([
      START,
      block(0, { type: 'text', text: '' }),
      delta(0, { type: 'text_delta', text: 'hi' }),
      stop(0),
      DROPPED,
      finish('end_turn', { output_tokens: 9 }),
      frame({ type: 'message_stop' }),
    ])
    expect(fault).toBeNull()
    expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))).toEqual([
      'text',
    ])
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
    })
  })
})

describe('a call with no arguments when a Messages reply is cut', () => {
  it('is sealed with empty arguments once its block closed', () => {
    const { facts } = run(
      [
        START,
        block(0, { type: 'tool_use', id: 't1', name: 'lookup', input: {} }),
        stop(0),
        block(1, { type: 'text', text: '' }),
        delta(1, { type: 'text_delta', text: 'x'.repeat(20) }),
        stop(1),
        finish('tool_use', { output_tokens: 9 }),
        frame({ type: 'message_stop' }),
      ],
      { budget: { outputTokens: 1, bufferBytes: 8 } },
    )
    expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))).toEqual([
      expect.objectContaining({
        kind: 'tool_call',
        callId: 't1',
        arguments: { kind: 'object', entries: [] },
      }),
      expect.objectContaining({ kind: 'text', text: 'x'.repeat(8) }),
    ])
  })
})
