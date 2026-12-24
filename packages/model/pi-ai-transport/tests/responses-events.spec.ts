import { writeJsonText } from '@omne-harness/json-text'
import type { ModelFault } from '@omne-harness/model-contract'
import type { TransportFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import type { PiProtocolFrame, PiResponseDecoder } from '../src/index.ts'
import { bindResponses } from '../src/responses/index.ts'
import { readItems, sealItems } from '../src/responses/reasoning.ts'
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
import { frame } from './support/messages-record.ts'
import {
  callItem,
  messageItem,
  reasoningItem,
  responsesRecord,
  stream,
} from './support/responses-record.ts'

const RECORD = responsesRecord()

const BUDGET: ReplyBudget = { outputTokens: 32_768, bufferBytes: 262_144 }

function decoder(budget = BUDGET): PiResponseDecoder {
  return bindResponses({
    record: RECORD,
    supplier: supplierOf(RECORD),
    meter: testMeter(RECORD, engineProbe()),
    limits: LIMITS,
    release: async () => {},
  }).createDecoder({
    request: fixedRequest(RECORD, { tools: [tool('lookup')] }),
    accounting: { place: 'gateway', costUnit: 'credit' },
    budget,
  })
}

const DROPPED = 'dropped'

function run(
  frames: readonly (PiProtocolFrame | typeof DROPPED)[],
  budget = BUDGET,
): Readonly<{ facts: readonly TransportFact[]; fault: ModelFault | null }> {
  const decoding = decoder(budget)
  const facts: TransportFact[] = []
  for (const item of frames) {
    const accepted = item === DROPPED ? decoding.frameDropped?.() : decoding.accept(item)
    if (accepted === undefined) throw new Error('the decoder takes no dropped frame')
    if (!('ok' in accepted)) return { facts, fault: accepted.failure }
    facts.push(...accepted.ok)
  }
  const ended = decoding.end()
  if (!('ok' in ended)) return { facts, fault: ended.failure }
  return { facts: [...facts, ...ended.ok], fault: null }
}

const protocol = (diagnostic: string) => ({
  cause: 'upstream-protocol',
  diagnostic,
  upstreamStatus: null,
})

const { created, added, done, partAdded, textDelta, textDone, partDone } = stream
const message0 = added(0, { id: 'm1', type: 'message', role: 'assistant', content: [] })
const reasoning0 = added(0, { id: 'rs_1', type: 'reasoning', summary: [] })
const call0 = added(0, { id: 'fc_1', type: 'function_call', call_id: 'c1', name: 'lookup' })

describe('the facts of a stream, in order', () => {
  it('opens each shown block with its kind, numbers the blocks in order, and seals them at the finish', () => {
    const { facts, fault } = run([
      created,
      frame({ type: 'response.in_progress', response: {} }),
      ...reasoningItem(0, 'rs_1', ['a']),
      added(1, { id: 'm1', type: 'message', role: 'assistant', content: [], phase: 'commentary' }),
      partAdded(1, 0, 'h'),
      textDelta(1, 'i'),
      textDelta(1, ''),
      textDone(1),
      partDone(1),
      partAdded(1, 1),
      textDelta(1, 'there', 1),
      textDone(1, 1),
      partDone(1, 1),
      done(1, { id: 'm1', type: 'message', role: 'assistant', phase: 'commentary' }),
      added(2, {
        id: 'fc_1',
        type: 'function_call',
        call_id: 'c1',
        name: 'lookup',
        arguments: '{"q":',
      }),
      stream.argumentsDelta(2, '"x"}'),
      done(2, { id: 'fc_1', type: 'function_call', call_id: 'c1', arguments: '{"q":"x"}' }),
      stream.completed(),
      { kind: 'end-marker' },
    ])
    expect(fault).toBeNull()
    expect(facts.filter(fact => fact.kind !== 'block-seal').slice(0, 9)).toEqual([
      { kind: 'block-open', index: '0', mode: 'append', content: 'thinking' },
      { kind: 'block-delta', index: '0', delta: 'a' },
      { kind: 'block-open', index: '1', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '1', delta: 'h' },
      { kind: 'block-delta', index: '1', delta: 'i' },
      { kind: 'block-open', index: '2', mode: 'append', content: 'text' },
      { kind: 'block-delta', index: '2', delta: 'there' },
      { kind: 'block-open', index: '3', mode: 'append', content: 'tool-arguments', tool: 'lookup' },
      { kind: 'block-delta', index: '3', delta: '{"q":' },
    ])
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact] : []))
    expect(seals.map(fact => [fact.index, fact.block.kind])).toEqual([
      ['0', 'thinking'],
      ['1', 'text'],
      ['2', 'text'],
      ['3', 'tool_call'],
      ['4', 'reasoning_state'],
    ])
    const state = seals[4]?.block
    if (state?.kind !== 'reasoning_state') throw new Error('state')
    const paired = seals.flatMap(fact =>
      fact.block.kind === 'thinking' ? [{ id: fact.block.id, text: fact.block.text }] : [],
    )
    expect(readItems(state.payload, paired)?.slice(1)).toEqual([
      { type: 'message', id: 'm1', parts: 2, phase: 'commentary' },
      { type: 'function_call', id: 'fc_1', callId: 'c1' },
    ])
  })

  it('takes summary part events around the summary text and opens nothing for an empty part', () => {
    const { facts, fault } = run([
      created,
      reasoning0,
      frame({ type: 'response.reasoning_summary_part.added', output_index: 0, summary_index: 0 }),
      stream.summaryDone(0, 0, ''),
      frame({ type: 'response.reasoning_summary_part.done', output_index: 0, summary_index: 0 }),
      stream.summaryDelta(0, 1, 'b'),
      stream.summaryDone(0, 1, 'b'),
      done(0, { id: 'rs_1', type: 'reasoning', summary: [] }),
      ...messageItem(1, 'm1', 'ok'),
      stream.completed(),
    ])
    expect(fault).toBeNull()
    expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))).toEqual([
      'thinking',
      'text',
      'reasoning_state',
    ])
  })
})

describe('what the decoder refuses', () => {
  it.each([
    ['an event before the start', [message0], 'event-before-start'],
    ['a second start', [created, created], 'response-restarted'],
    [
      'an item out of order',
      [created, added(1, { id: 'm1', type: 'message', role: 'assistant' })],
      'item-out-of-order',
    ],
    ['an item over an open one', [created, message0, reasoning0], 'item-out-of-order'],
    ['a part of no message', [created, reasoning0, partAdded(0)], 'part-out-of-order'],
    ['a part out of order', [created, message0, partAdded(0, 1)], 'part-out-of-order'],
    [
      'a part over an open one',
      [created, message0, partAdded(0), partAdded(0)],
      'part-out-of-order',
    ],
    ['text with no open part', [created, message0, textDelta(0, 'x')], 'delta-out-of-place'],
    [
      'text for another item',
      [created, message0, partAdded(0), textDelta(1, 'x')],
      'delta-out-of-place',
    ],
    [
      'text for another part',
      [created, message0, partAdded(0), textDelta(0, 'x', 1)],
      'delta-out-of-place',
    ],
    ['the end of a part not open', [created, message0, textDone(0)], 'stop-out-of-place'],
    [
      'a part done while it is open',
      [created, message0, partAdded(0), partDone(0)],
      'stop-out-of-place',
    ],
    [
      'a part done while the next is open',
      [created, message0, partAdded(0), textDone(0), partAdded(0, 1), partDone(0)],
      'stop-out-of-place',
    ],
    [
      'arguments on a message',
      [created, message0, stream.argumentsDelta(0, '{}')],
      'delta-out-of-place',
    ],
    [
      'the end of arguments on a message',
      [
        created,
        message0,
        frame({ type: 'response.function_call_arguments.done', output_index: 0 }),
      ],
      'delta-out-of-place',
    ],
    [
      'a summary on a message',
      [created, message0, stream.summaryDelta(0, 0, 'x')],
      'delta-out-of-place',
    ],
    [
      'a summary part event on a message',
      [
        created,
        message0,
        frame({ type: 'response.reasoning_summary_part.added', output_index: 0, summary_index: 0 }),
      ],
      'delta-out-of-place',
    ],
    [
      'a summary out of order',
      [created, reasoning0, stream.summaryDelta(0, 1, 'x')],
      'delta-out-of-place',
    ],
    [
      'a summary over an open one',
      [created, reasoning0, stream.summaryDelta(0, 0, 'x'), stream.summaryDelta(0, 1, 'y')],
      'delta-out-of-place',
    ],
    [
      'the end of a summary not open',
      [created, reasoning0, stream.summaryDone(0, 0, 'x')],
      'stop-out-of-place',
    ],
    [
      'the end of a summary on a message',
      [created, message0, stream.summaryDone(0, 0, '')],
      'stop-out-of-place',
    ],
    [
      'the end of another summary',
      [created, reasoning0, stream.summaryDelta(0, 0, 'x'), stream.summaryDone(0, 1, 'x')],
      'stop-out-of-place',
    ],
    [
      'an item done that is not open',
      [created, done(0, { id: 'm1', type: 'message' })],
      'item-out-of-place',
    ],
    [
      'an item done at another index',
      [created, message0, done(1, { id: 'm1', type: 'message' })],
      'item-out-of-place',
    ],
    [
      'an item done of another type',
      [created, message0, done(0, { id: 'm1', type: 'reasoning' })],
      'item-out-of-place',
    ],
    [
      'an item done with another id',
      [created, message0, done(0, { id: 'm2', type: 'message' })],
      'item-out-of-place',
    ],
    [
      'a message done with an open part',
      [created, message0, partAdded(0), done(0, { id: 'm1', type: 'message' })],
      'item-out-of-place',
    ],
    [
      'a reasoning item done with an open summary',
      [
        created,
        reasoning0,
        stream.summaryDelta(0, 0, 'x'),
        done(0, { id: 'rs_1', type: 'reasoning' }),
      ],
      'item-out-of-place',
    ],
    [
      'a call done with another call id',
      [created, call0, done(0, { id: 'fc_1', type: 'function_call', call_id: 'c2' })],
      'item-out-of-place',
    ],
    [
      'a finish with an open item',
      [created, message0, stream.completed()],
      'finish-with-open-item',
    ],
    [
      'an incomplete response without a reason',
      [created, ...messageItem(0, 'm1', 'x'), stream.incomplete(null)],
      'finish-without-reason',
    ],
    [
      'content after the finish',
      [created, ...messageItem(0, 'm1', 'x'), stream.completed(), created],
      'content-after-finish',
    ],
  ] as const)('refuses %s', (_case, frames, diagnostic) => {
    expect(run(frames as readonly PiProtocolFrame[]).fault).toEqual(protocol(diagnostic))
  })

  it('gives a call whose arguments are not JSON as the text it came with', () => {
    const { facts, fault } = run([created, ...callItem(0, 'fc_1', 'c1', '{'), stream.completed()])
    expect(fault).toBeNull()
    expect(facts.filter(fact => fact.kind === 'block-seal')).toMatchObject([
      { block: { kind: 'tool_call_unparsed', callId: 'c1', raw: '{' } },
    ])
  })

  it('refuses a frame after the decoder ended, and a second end', () => {
    const decoding = decoder()
    for (const item of [created, ...messageItem(0, 'm1', 'a'), stream.completed()])
      decoding.accept(item)
    expect('ok' in decoding.end()).toBe(true)
    expect(decoding.accept(created)).toEqual({ failure: protocol('frame-after-end') })
    expect(decoding.end()).toEqual({ failure: protocol('decoder-already-ended') })
  })

  it('truncates the reply where its buffer budget runs out, keeps what fit, and reads the rest for its usage', () => {
    const { facts, fault } = run(
      [
        created,
        message0,
        partAdded(0),
        textDelta(0, 'hé' + 'x'.repeat(20)),
        textDelta(0, 'more'),
        textDone(0),
        partDone(0),
        done(0, { id: 'm1', type: 'message', role: 'assistant' }),
        stream.completed({ input_tokens: 7, output_tokens: 9 }),
      ],
      { outputTokens: 1, bufferBytes: 10 },
    )
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([expect.objectContaining({ kind: 'text', text: 'hé' + 'x'.repeat(7) })])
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

  it('takes a reply heavy in reasoning summaries whole: a summary counts once, not again when its item ends', () => {
    const summary = 'σ'.repeat(100)
    const text = 'y'.repeat(100)
    const { facts, fault } = run(
      [
        created,
        ...reasoningItem(0, 'rs_1', [summary]),
        ...messageItem(1, 'm1', text),
        stream.completed(),
      ],
      { outputTokens: 64, bufferBytes: 512 },
    )
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals.map(block => block.kind)).toEqual(['thinking', 'text', 'reasoning_state'])
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'stop' },
    })
  })

  it('truncates at a dropped frame: keeps what came before it, and reads the rest for its usage', () => {
    const { facts, fault } = run([
      created,
      message0,
      partAdded(0),
      textDelta(0, 'hello'),
      DROPPED,
      textDelta(0, 'more'),
      textDone(0),
      partDone(0),
      DROPPED,
      stream.completed({ input_tokens: 7, output_tokens: 9 }),
    ])
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([expect.objectContaining({ kind: 'text', text: 'hello' })])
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

  it('fails as upstream-protocol at a dropped frame before the response is created or after it completed', () => {
    expect(run([DROPPED]).fault).toEqual(protocol('sse-event-too-large'))
    const after = run([created, ...messageItem(0, 'm1', 'hi'), stream.completed(), DROPPED])
    expect(after.fault).toEqual(protocol('sse-event-too-large'))
  })

  it('leaves the summary growing and seals no reasoning state when the dropped frame fell inside a reasoning item', () => {
    const { facts, fault } = run([
      created,
      ...reasoningItem(0, 'rs_1', ['first']),
      added(1, { id: 'rs_2', type: 'reasoning', summary: [] }),
      stream.summaryDelta(1, 0, 'ab'),
      DROPPED,
    ])
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals.map(block => [block.kind, 'text' in block ? block.text : null])).toEqual([
      ['thinking', 'first'],
    ])
    expect(facts.at(-1)).toMatchObject({ termination: { truncation: 'buffer-budget' } })
  })

  it('leaves the summary it cut growing and seals no reasoning state when the budget runs out inside a summary', () => {
    const { facts, fault } = run([created, reasoning0, stream.summaryDelta(0, 0, 'abcdef')], {
      outputTokens: 1,
      bufferBytes: 4,
    })
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([])
    expect(facts.filter(fact => fact.kind === 'block-delta')).toEqual([
      { kind: 'block-delta', index: '0', delta: 'abcd' },
    ])
    expect(facts.at(-1)).toMatchObject({ termination: { truncation: 'buffer-budget' } })
  })

  it('seals the calls that ended whole when the budget runs out in a later call, not the call cut short', () => {
    const { facts, fault } = run(
      [
        created,
        call0,
        stream.argumentsDelta(0, '{"q":1}'),
        done(0, { id: 'fc_1', type: 'function_call', call_id: 'c1', arguments: '{"q":1}' }),
        added(1, { id: 'fc_2', type: 'function_call', call_id: 'c2', name: 'lookup' }),
        stream.argumentsDelta(1, '{"q":"long"}'),
      ],
      { outputTokens: 1, bufferBytes: 14 },
    )
    expect(fault).toBeNull()
    const seals = facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))
    expect(seals).toEqual([expect.objectContaining({ kind: 'tool_call', callId: 'c1' })])
    expect(facts.at(-1)).toMatchObject({ termination: { truncation: 'buffer-budget' } })
  })
})

describe('the events the reader refuses', () => {
  it.each([
    ['an event without a type', { output_index: 0 }, 'event-without-type'],
    ['an event whose type is not a type name', { type: 'Response Paused' }, 'unsupported-event'],
    ['a frame that is not an object', ['x'], 'event-not-object'],
    [
      'an item event without its index',
      { type: 'response.output_item.added', item: {} },
      'event-without-index',
    ],
    [
      'an item event without its item',
      { type: 'response.output_item.added', output_index: 0 },
      'item-without-members',
    ],
    [
      'an item of an unknown type',
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: 'w', type: 'web_search_call' },
      },
      'unsupported-item',
    ],
    [
      'a message not written by the assistant',
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: 'm', type: 'message', role: 'user' },
      },
      'unsupported-item',
    ],
    [
      'an item without an id',
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning' } },
      'item-without-members',
    ],
    [
      'a call without its call id',
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { id: 'f', type: 'function_call', name: 'n' },
      },
      'item-without-members',
    ],
    [
      'a done call without its call id',
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { id: 'f', type: 'function_call' },
      },
      'item-without-members',
    ],
    [
      'a done item of an unknown type',
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { id: 'f', type: 'image_generation_call' },
      },
      'unsupported-item',
    ],
    [
      'a refusal part',
      {
        type: 'response.content_part.added',
        output_index: 0,
        content_index: 0,
        part: { type: 'refusal', refusal: 'no' },
      },
      'unsupported-part',
    ],
    [
      'a text delta without its part index',
      { type: 'response.output_text.delta', output_index: 0, delta: 'x' },
      'event-without-index',
    ],
    [
      'a text delta without its text',
      { type: 'response.output_text.delta', output_index: 0, content_index: 0 },
      'event-without-text',
    ],
  ])('refuses %s', (_case, value, diagnostic) => {
    expect(run([frame(value)]).fault).toEqual(protocol(diagnostic))
  })
})

describe('the reasoning state payload', () => {
  const reasoning = {
    kind: 'object',
    entries: [
      { key: 'id', value: { kind: 'string', value: 'rs_1' } },
      { key: 'type', value: { kind: 'string', value: 'reasoning' } },
    ],
  } as const

  it('reads back what it sealed, keys in order', () => {
    const entries = [
      { type: 'reasoning', item: reasoning },
      { type: 'message', id: 'm1', parts: 12, phase: 'commentary' },
      { type: 'message', id: 'm2', parts: 0, phase: null },
      { type: 'function_call', id: 'fc_1', callId: 'c1' },
    ] as const
    const payload = sealItems(entries, [])
    expect(writeJsonText(payload)).toBe(
      '[{"item":{"id":"rs_1","type":"reasoning"},"type":"reasoning"},' +
        '{"id":"m1","parts":12,"phase":"commentary","type":"message"},' +
        '{"id":"m2","parts":0,"phase":null,"type":"message"},' +
        '{"call_id":"c1","id":"fc_1","type":"function_call"}]',
    )
    expect(readItems(payload, [])).toEqual(entries)
  })

  const summarized = jsonTree(
    '{"encrypted_content":"e","id":"rs_1","summary":[{"text":"one","type":"summary_text"},{"text":"two","type":"summary_text"}],"type":"reasoning"}',
  )

  it('keeps each summary text the paired thinking holds as where it lies, and reads the item back as it came', () => {
    const paired = [
      { id: blockId('k1'), text: 'one' },
      { id: blockId('k2'), text: 'two' },
    ]
    const payload = sealItems([{ type: 'reasoning', item: summarized }], paired)
    expect(writeJsonText(payload)).toBe(
      '[{"item":{"encrypted_content":"e","id":"rs_1","summary":[' +
        '{"text":{"block":"k1","start":0,"end":3},"type":"summary_text"},' +
        '{"text":{"block":"k2","start":0,"end":3},"type":"summary_text"}' +
        '],"type":"reasoning"},"type":"reasoning"}]',
    )
    expect(readItems(payload, paired)).toEqual([{ type: 'reasoning', item: summarized }])
  })

  it('keeps a summary text no paired thinking holds as it came', () => {
    const paired = [{ id: blockId('k1'), text: 'other' }]
    const payload = sealItems([{ type: 'reasoning', item: summarized }], paired)
    expect(writeJsonText(payload)).toContain('"text":"one"')
    expect(writeJsonText(payload)).toContain('"text":"two"')
    expect(readItems(payload, paired)).toEqual([{ type: 'reasoning', item: summarized }])
  })

  it('reads a summary placed in a block it does not pair with as not a payload of this engine', () => {
    const paired = [{ id: blockId('k1'), text: 'one' }]
    const payload = sealItems(
      [{ type: 'reasoning', item: summarized }],
      [...paired, { id: blockId('k2'), text: 'two' }],
    )
    expect(readItems(payload, paired)).toBeNull()
  })

  it.each([
    ['a string', '"not a list"'],
    ['a value that is not a list', '{"type":"message"}'],
    ['an empty list', '[]'],
    ['an item that is not an object', '["x"]'],
    ['an item of another type', '[{"text":"t","type":"text"}]'],
    ['a reasoning entry without its item', '[{"type":"reasoning"}]'],
    ['a reasoning entry whose item is not an object', '[{"item":"r","type":"reasoning"}]'],
    [
      'a reasoning item of another type',
      '[{"item":{"id":"r","type":"message"},"type":"reasoning"}]',
    ],
    ['a reasoning item without its id', '[{"item":{"type":"reasoning"},"type":"reasoning"}]'],
    ['a message without its id', '[{"parts":1,"phase":null,"type":"message"}]'],
    ['a message without its part count', '[{"id":"m","phase":null,"type":"message"}]'],
    [
      'a message with a part count that is not a count',
      '[{"id":"m","parts":1.5,"phase":null,"type":"message"}]',
    ],
    [
      'a message with a part count of more than nine digits',
      '[{"id":"m","parts":1000000000,"phase":null,"type":"message"}]',
    ],
    ['a message without its phase', '[{"id":"m","parts":1,"type":"message"}]'],
    [
      'a message with a phase that is not a word',
      '[{"id":"m","parts":1,"phase":"A B","type":"message"}]',
    ],
    ['a call without its call id', '[{"id":"f","type":"function_call"}]'],
    ['a call with an empty id', '[{"call_id":"c","id":"","type":"function_call"}]'],
  ])('reads %s as not a payload of this engine', (_case, payload) => {
    expect(readItems(jsonTree(payload), [])).toBeNull()
  })
})

describe('the buffer budget of a Responses reply, case by case', () => {
  const kinds = (facts: readonly TransportFact[]) =>
    facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))
  const TRUNCATED = {
    kind: 'ended',
    termination: { kind: 'completed', reason: 'limit', truncation: 'buffer-budget' },
  }

  it('seals the reasoning state when it cuts the answer, and leaves it out when it cuts the reasoning', () => {
    const answer = run(
      [
        created,
        ...reasoningItem(0, 'rs_1', ['why']),
        added(1, { id: 'm1', type: 'message', role: 'assistant', content: [] }),
        partAdded(1),
        textDelta(1, 'y'.repeat(600)),
        stream.completed(),
      ],
      { outputTokens: 64, bufferBytes: 512 },
    )
    expect(kinds(answer.facts)).toEqual(['thinking', 'text', 'reasoning_state'])
    expect(answer.facts.at(-1)).toEqual(TRUNCATED)
    const dropped = run(
      [
        created,
        ...reasoningItem(0, 'rs_1', ['why']),
        added(1, { id: 'm1', type: 'message', role: 'assistant', content: [] }),
        partAdded(1),
        textDelta(1, 'y'),
        DROPPED,
        stream.completed(),
      ],
      { outputTokens: 64, bufferBytes: 512 },
    )
    expect(kinds(dropped.facts)).toEqual(['thinking', 'text', 'reasoning_state'])
    expect(dropped.facts.at(-1)).toEqual(TRUNCATED)
  })

  it('leaves the state out when it cuts a later reasoning item, though an earlier one was whole', () => {
    const { facts } = run(
      [
        created,
        ...reasoningItem(0, 'rs_1', ['why']),
        added(1, { id: 'rs_2', type: 'reasoning', summary: [] }),
        stream.summaryDelta(1, 0, 'σ'.repeat(400)),
        stream.completed(),
      ],
      { outputTokens: 64, bufferBytes: 512 },
    )
    expect(kinds(facts)).not.toContain('reasoning_state')
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('counts each text piece after the ones before it, cuts once the budget is full, and adds no empty piece', () => {
    const { facts } = run(
      [
        created,
        message0,
        partAdded(0),
        textDelta(0, 'abcde'),
        textDelta(0, 'fgh'),
        textDelta(0, 'q'),
        stream.completed(),
      ],
      { outputTokens: 1, bufferBytes: 8 },
    )
    expect(facts.filter(fact => fact.kind === 'block-delta' && fact.delta === '')).toEqual([])
    expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))).toEqual([
      expect.objectContaining({ kind: 'text', text: 'abcdefgh' }),
    ])
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('takes arguments that fill the budget to the byte, and cuts at the next byte', () => {
    const at = (bufferBytes: number) =>
      run([created, ...callItem(0, 'fc_1', 'c1', '{"a":1}'), stream.completed()], {
        outputTokens: 1,
        bufferBytes,
      })
    expect(at(7).facts.at(-1)).toMatchObject({ termination: { reason: 'tool-suggestions' } })
    expect(at(6).facts.at(-1)).toEqual(TRUNCATED)
  })

  it('cannot read a frame too large for it after the response finished', () => {
    const { fault } = run([created, ...messageItem(0, 'm1', 'x'), stream.completed(), DROPPED])
    expect(fault).toEqual(protocol('sse-event-too-large'))
  })

  it('reads the usage of an incomplete response that ends a reply it cut', () => {
    const { facts } = run(
      [
        created,
        message0,
        partAdded(0),
        textDelta(0, 'x'.repeat(20)),
        stream.incomplete('max_output_tokens', { input_tokens: 7, output_tokens: 9 }),
      ],
      { outputTokens: 1, bufferBytes: 8 },
    )
    expect(facts.at(-2)).toMatchObject({
      kind: 'account',
      value: {
        usage: expect.arrayContaining([
          { name: 'output', state: 'known', lexeme: '9', unit: 'token' },
        ]),
      },
    })
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })

  it('ends with an incomplete response as with a completed one', () => {
    const { facts, fault } = run([
      created,
      ...messageItem(0, 'm1', 'x'),
      stream.incomplete('max_output_tokens'),
    ])
    expect(fault).toBeNull()
    expect(facts.at(-1)).toMatchObject({ kind: 'ended', termination: { kind: 'completed' } })
  })

  it('ends as truncated, sealing no reasoning state, when the state of a finished reply does not fit the budget', () => {
    const { facts, fault } = run(
      [
        created,
        ...reasoningItem(0, 'rs_1', ['a']),
        ...messageItem(1, 'm1', 'b'),
        stream.completed(),
      ],
      { outputTokens: 64, bufferBytes: 40 },
    )
    expect(fault).toBeNull()
    expect(kinds(facts)).toEqual(['thinking', 'text'])
    expect(facts.at(-1)).toEqual(TRUNCATED)
  })
})

describe('a call with no arguments when a Responses reply is cut', () => {
  it('is sealed with empty arguments once its item is done', () => {
    const { facts } = run(
      [
        created,
        ...callItem(0, 'fc_1', 'c1', ''),
        added(1, { id: 'm1', type: 'message', role: 'assistant', content: [] }),
        partAdded(1),
        textDelta(1, 'x'.repeat(20)),
        stream.completed(),
      ],
      { outputTokens: 1, bufferBytes: 8 },
    )
    expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))).toEqual([
      expect.objectContaining({
        kind: 'tool_call',
        callId: 'c1',
        arguments: { kind: 'object', entries: [] },
      }),
      expect.objectContaining({ kind: 'text', text: 'x'.repeat(8) }),
    ])
  })
})
