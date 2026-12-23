import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { SentFact } from '@omne-harness/model-contract/provider'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { eventsOf } from '../src/batch/reply.ts'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { EngineEndpoint } from '../src/config.ts'
import type { PiChatBinding, PiProtocolFrame } from '../src/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import { bindResponses } from '../src/responses/index.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  tool,
  TEST_BUDGET,
} from './support/chat-record.ts'
import { framesOf, messagesRecord } from './support/messages-record.ts'
import { responsesFramesOf, responsesRecord } from './support/responses-record.ts'

const ACCOUNTING = { place: 'gateway', costUnit: 'gateway-credit' }
const SERVED = {
  serving: { order: ['lab'] as const, reports: ['Lab', 'Anthropic', 'OpenAI'] as const },
} as const
const JSON_LIMITS = {
  maxBytes: 1 << 22,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 1 << 20,
  maxNumberLength: 64,
}
const release = async () => {}
const common = <R extends ReturnType<typeof testRecord> | ReturnType<typeof messagesRecord>>(
  record: R,
) => ({ record, supplier: supplierOf(record), limits: LIMITS, release })

const chat = testRecord(SERVED)
const messages = messagesRecord(SERVED)
const responses = responsesRecord({ serving: { order: ['lab'], reports: ['Lab'] } })
const BINDINGS: Readonly<Record<EngineEndpoint, () => PiChatBinding>> = {
  'chat-completions': () => {
    const probe = engineProbe()
    return bindChatCompletions({
      ...common(chat),
      hooks: testHooks(probe, true),
      meter: testMeter(chat, probe),
    })
  },
  messages: () => bindMessages({ ...common(messages), meter: testMeter(messages, engineProbe()) }),
  responses: () =>
    bindResponses({
      record: responses,
      supplier: supplierOf(responses),
      limits: LIMITS,
      release,
      meter: testMeter(responses, engineProbe()),
    }),
}
const RECORDS = { 'chat-completions': chat, messages, responses }
const TOOLS = [tool('get_weather'), tool('lookup')]

function json(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), JSON_LIMITS)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return read.value
}
const plain = (value: JsonValue): any => JSON.parse(writeJsonText(value))
const values = (frames: readonly PiProtocolFrame[]): readonly JsonValue[] =>
  frames.flatMap(each => (each.kind === 'data' ? [each.value] : []))

/** The facts of a run of events, each block's growth joined: how a stream was cut into pieces is not a fact of the reply. */
function factsOf(endpoint: EngineEndpoint, events: readonly JsonValue[]): readonly SentFact[] {
  const decoder = BINDINGS[endpoint]().createDecoder({
    request: fixedRequest(RECORDS[endpoint] as typeof chat, { tools: TOOLS }),
    accounting: ACCOUNTING,
    budget: TEST_BUDGET,
  })
  const facts: SentFact[] = []
  const take = (read: ReturnType<typeof decoder.end>) => {
    if (!('ok' in read)) throw new Error(JSON.stringify(read.failure))
    for (const fact of read.ok) {
      const last = facts.at(-1)
      if (fact.kind !== 'block-delta' || last?.kind !== 'block-delta' || last.index !== fact.index)
        facts.push(fact)
      else facts[facts.length - 1] = { ...last, delta: last.delta + fact.delta }
    }
  }
  for (const value of events) take(decoder.accept({ kind: 'data', value }))
  take(decoder.end())
  const tools = new Set(
    facts.flatMap(fact =>
      fact.kind === 'block-open' && fact.content === 'tool-arguments' ? [fact.index] : [],
    ),
  )
  // Arguments given whole are a value, not a text: the blanks a stream wrote between its members are gone.
  return facts.map(fact =>
    fact.kind === 'block-delta' && tools.has(fact.index)
      ? { ...fact, delta: JSON.stringify(JSON.parse(fact.delta)) }
      : fact,
  )
}

/** The message a recorded stream adds up to, as the same interface answers it whole. */
function wholeMessage(events: readonly any[]): any {
  const { message } = events[0]
  const content: any[] = []
  for (const event of events) {
    if (event.type === 'content_block_start')
      content.push({
        ...event.content_block,
        ...(event.content_block.type === 'tool_use' && { input: '' }),
      })
    if (event.type !== 'content_block_delta') continue
    const block = content[event.index]
    const { text, thinking, signature, partial_json } = event.delta
    if (text !== undefined) block.text += text
    if (thinking !== undefined) block.thinking += thinking
    if (signature !== undefined) block.signature += signature
    if (partial_json !== undefined) block.input += partial_json
  }
  const end = events.find(event => event.type === 'message_delta')
  return {
    ...message,
    content: content.map(block =>
      block.type === 'tool_use' ? { ...block, input: JSON.parse(block.input || '{}') } : block,
    ),
    stop_reason: end.delta.stop_reason,
    usage: { ...message.usage, ...end.usage },
  }
}

describe('a whole reply, cut into the events its stream carries', () => {
  it.each(['text-and-tool.sse', 'thinking-and-tool.sse'])(
    'gives the facts of the recorded messages stream %s',
    fixture => {
      const events = values(framesOf(fixture))
      const whole = json(wholeMessage(events.map(plain)))
      expect(factsOf('messages', eventsOf('messages', whole, undefined))).toEqual(
        factsOf('messages', events),
      )
    },
  )

  it.each(['message-call.sse', 'reasoning-message-call.sse', 'reasoning-message-call-2.sse'])(
    'gives the facts of the recorded responses stream %s',
    fixture => {
      const events = values(responsesFramesOf(fixture))
      const whole = plain(events.at(-1) as JsonValue).response
      expect(whole.output.length).toBeGreaterThan(1)
      expect(factsOf('responses', eventsOf('responses', json(whole), undefined))).toEqual(
        factsOf('responses', events),
      )
    },
  )

  const piece = fc.string({ minLength: 1, maxLength: 12 })
  const pieces = fc.array(piece, { minLength: 1, maxLength: 4 })
  const call = fc.record({
    name: fc.constantFrom('get_weather', 'lookup'),
    city: fc.string({ maxLength: 8 }),
  })
  const reply = fc
    .record({
      reasoning: fc.option(pieces, { nil: null }),
      content: fc.option(pieces, { nil: null }),
      calls: fc.array(call, { maxLength: 3 }),
      cost: fc.option(fc.integer({ min: 0, max: 900 }), { nil: null }),
    })
    .filter(({ content, calls }) => content !== null || calls.length > 0)

  it('gives the facts of any chat stream it adds up from, whatever pieces it came in', () => {
    fc.assert(
      fc.property(reply, ({ reasoning, content, calls, cost }) => {
        const head = { model: 'lab/model-a', provider: 'Lab' }
        const usage = {
          prompt_tokens: 9,
          completion_tokens: 4,
          ...(cost === null ? {} : { cost: cost / 1000 }),
        }
        const finish = calls.length > 0 ? 'tool_calls' : 'stop'
        const made = calls.map(({ name, city }, index) => ({
          index,
          id: `call_${index}`,
          type: 'function',
          function: { name, arguments: JSON.stringify({ city }) },
        }))
        const chunk = (delta: object, more: object = {}, tail: object = {}) =>
          json({ ...head, choices: [{ index: 0, delta, finish_reason: null, ...more }], ...tail })
        const streamed = [
          ...(reasoning ?? []).map(each => chunk({ reasoning: each })),
          ...(content ?? []).map(each => chunk({ content: each })),
          ...made.map(each => chunk({ tool_calls: [each] })),
          chunk({}, { finish_reason: finish }),
          json({ ...head, choices: [], usage }),
        ]
        const message = {
          role: 'assistant',
          content: content?.join('') ?? null,
          refusal: null,
          reasoning: reasoning?.join('') ?? null,
          tool_calls: made.map(({ index: _index, ...each }) => each),
        }
        const whole = json({
          ...head,
          choices: [{ index: 0, message, finish_reason: finish }],
          usage,
        })
        expect(factsOf('chat-completions', eventsOf('chat-completions', whole, undefined))).toEqual(
          factsOf('chat-completions', streamed),
        )
      }),
    )
  })
})

describe('the cost of a whole reply', () => {
  const costOf = (facts: readonly SentFact[]) =>
    facts.flatMap(fact => (fact.kind === 'account' ? fact.value.cost : []))
  const whole = (usage: object) =>
    json({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'lab/model-a',
      provider: 'Anthropic',
      content: [{ type: 'text', text: 'Paris' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 9, output_tokens: 2, ...usage },
    })
  const lexeme = (value: string): JsonValue => ({ kind: 'number', lexeme: value })

  it('is the one its batch reports when the reply carries none', () => {
    const read = factsOf(
      'messages',
      eventsOf('messages', whole({ cost: null }), lexeme('0.0000137')),
    )
    expect(costOf(read)).toMatchObject([{ state: 'known', lexeme: '0.0000137' }])
  })

  it('stays its own when the reply carries one, and unknown when neither says', () => {
    expect(
      costOf(factsOf('messages', eventsOf('messages', whole({ cost: 0.5 }), lexeme('0.7')))),
    ).toMatchObject([{ state: 'known', lexeme: '0.5' }])
    expect(costOf(factsOf('messages', eventsOf('messages', whole({}), undefined)))).toMatchObject([
      { state: 'unknown' },
    ])
  })
})
