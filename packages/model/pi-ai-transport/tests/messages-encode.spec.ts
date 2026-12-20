import type { ContentBlock } from '@omne-harness/content-block'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { PiChatBinding } from '../src/index.ts'
import { bindMessages, type MessagesRecord } from '../src/messages/index.ts'
import { sealThinking } from '../src/messages/reasoning.ts'
import { FILE_OMITTED_TEXT, MEDIA_OMITTED_TEXT } from '../src/media-fit.ts'
import {
  FORMAT,
  LIMITS,
  SCOPE,
  callBlock,
  engineProbe,
  fixedRequest,
  imageBlock,
  message,
  PICTURE_BYTES,
  pictureBlock,
  pictureRead,
  resultBlock,
  stateBlock,
  supplierOf,
  testMeter,
  textBlock,
  thinkingBlock,
  tool,
  type RequestParts,
  DOCUMENT_BYTES,
  documentBlock,
  documentRead,
  NATIVE_PARSING,
  PDF_WIRE,
  WORDS_TEXT,
  wordsBlock,
  wordsRead,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'

const UNBOUND = messagesRecord({
  replay: { declaration: {}, formats: { produces: FORMAT, accepts: [FORMAT] }, binding: 'none' },
})

function bind(record: MessagesRecord = messagesRecord()): PiChatBinding {
  const probe = engineProbe()
  return bindMessages({
    record,
    supplier: supplierOf(record),
    meter: testMeter(record, probe),
    limits: LIMITS,
    release: async () => {},
  })
}

function encode(record: MessagesRecord, parts: RequestParts = {}) {
  const request: LlmModelRequest = fixedRequest(record, parts)
  return bind(record).encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
}

function body(outcome: ReturnType<typeof encode>): Record<string, unknown> {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  return JSON.parse(writeJsonText(outcome.ok.body)) as Record<string, unknown>
}

// An output schema as the request carries it, and the same as plain JSON.
const PLAIN_SCHEMA = {
  type: 'object',
  properties: { city: { type: 'string' } },
  required: ['city'],
  additionalProperties: false,
}
const OUTPUT_SCHEMA = (() => {
  const read = readJsonText(JSON.stringify(PLAIN_SCHEMA), {
    maxBytes: 4096,
    maxDepth: 16,
    maxItems: 64,
    maxMembers: 64,
    maxStringLength: 256,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('the fixture is not JSON')
  return read.value
})()

const adapterOf = (record: MessagesRecord) => supplierOf(record).adoption

function effort(record: MessagesRecord, value: string) {
  return {
    supplier: adapterOf(record),
    applied: { kind: 'reasoning-effort', value },
    origin: { kind: 'default', source: adapterOf(record) },
  }
}

const SIGNED = sealThinking(
  [{ type: 'thinking', thinking: 'plan the call', signature: 'sig-1' }],
  [],
)

function answered(record: MessagesRecord): readonly unknown[] {
  return [
    message('u1', 'user', [textBlock('b1', 'weather in Oslo?')]),
    message(
      'a1',
      'assistant',
      [
        thinkingBlock('k1', 'plan the call'),
        stateBlock('s1', SIGNED),
        textBlock('t1', 'checking'),
        callBlock('c1', 'call-1', 'get_weather'),
        callBlock('c2', 'call-2', 'get_weather'),
      ],
      { replay: { scope: SCOPE, format: record.replay.formats.produces, at: [1] } },
    ),
    message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('x2', 'sunny')]),
    message('r2', 'tool', [resultBlock('y1', 'call-2'), imageBlock('y2')]),
    message('m1', 'system_reminder', [textBlock('z1', 'context.window-usage: 2% used')]),
  ]
}

describe('encode: the body', () => {
  it('writes the route, the pinned upstream, stream, the output ceiling and adaptive thinking that drops a mismatched block', () => {
    const outcome = encode(messagesRecord(), { system: [textBlock('s1', 'be brief')] })
    expect(writeJsonText(('ok' in outcome && outcome.ok.body) || { kind: 'null' })).toBe(
      '{"max_tokens":4096,"messages":[{"content":[{"text":"hello","type":"text"}],"role":"user"}],' +
        '"model":"lab/model-a","provider":{"allow_fallbacks":false,"order":["lab"]},"stream":true,' +
        '"system":[{"text":"be brief","type":"text"}],' +
        '"thinking":{"block_binding":{"prefix_mismatch_behavior":"drop_block"},"display":"summarized","type":"adaptive"}}',
    )
  })

  it('leaves the block binding out for a model that does not bind its reasoning to the prefix, and the display out when the record has none', () => {
    const record = messagesRecord({
      ...UNBOUND,
      wire: { ...UNBOUND.wire, thinking: { display: null } },
    })
    expect(body(encode(record)).thinking).toEqual({ type: 'adaptive' })
  })

  it('writes the effort under output_config, and stop sequences under their own name', () => {
    const record = messagesRecord()
    const parsed = body(
      encode(record, {
        parameterAdoptions: [
          effort(record, 'high'),
          {
            supplier: adapterOf(record),
            applied: { kind: 'stop', value: ['END'] },
            origin: { kind: 'default', source: adapterOf(record) },
          },
        ],
      }),
    )
    expect(parsed.output_config).toEqual({ effort: 'high' })
    expect(parsed.stop_sequences).toEqual(['END'])
  })

  it('marks the last part of the last message for the cache with the record ttl', () => {
    const record = messagesRecord({
      wire: { ...messagesRecord().wire, cache: { kind: 'explicit', ttl: '1h' } },
    })
    const messages = body(encode(record)).messages as { content: unknown[] }[]
    expect(messages.at(-1)?.content.at(-1)).toEqual({
      type: 'text',
      text: 'hello',
      cache_control: { type: 'ephemeral', ttl: '1h' },
    })
  })
})

describe('encode: the parts marked for the cache', () => {
  const record = messagesRecord({
    wire: { ...messagesRecord().wire, cache: { kind: 'explicit', ttl: '1h' } },
  })
  /** Where the marks of a request lie: the turn and the part of each, in order. */
  function marksOf(messages: readonly unknown[]): readonly (readonly [number, number])[] {
    const turns = body(encode(record, { messages })).messages as { content: object[] }[]
    return turns.flatMap((turn, at) =>
      turn.content.flatMap((part, index) =>
        'cache_control' in part ? [[at, index] as const] : [],
      ),
    )
  }
  const texts = (id: string, count: number) =>
    Array.from({ length: count }, (_, index) => textBlock(`${id}-${index}`, `${id} ${index}`))
  const asked = message('u1', 'user', texts('first', 2))
  const answered = message('a1', 'assistant', [textBlock('r1', 'an answer')])

  it('is the end alone while the turns after the request before it add few parts', () => {
    expect(marksOf([asked])).toEqual([[0, 1]])
    expect(marksOf([asked, answered, message('u2', 'user', texts('next', 14))])).toEqual([[2, 13]])
  })

  it('is the end of the request before it too once those turns add more parts than a mark reaches', () => {
    // Fifteen parts are reached; the answer and fifteen parts after it are sixteen.
    expect(marksOf([asked, answered, message('u2', 'user', texts('next', 15))])).toEqual([
      [0, 1],
      [2, 14],
    ])
  })

  it('counts the parts of every turn after the request before it, however they are split', () => {
    const more = [
      message('u2', 'user', texts('second', 8)),
      message('u3', 'user', texts('third', 8)),
    ]
    expect(marksOf([asked, answered, ...more])).toEqual([
      [0, 1],
      [3, 7],
    ])
  })

  it('takes the request before the last answer, not an older one', () => {
    const history = [
      asked,
      answered,
      message('u2', 'user', texts('second', 3)),
      message('a2', 'assistant', [textBlock('r2', 'another answer')]),
      message('u3', 'user', texts('third', 20)),
    ]
    expect(marksOf(history)).toEqual([
      [2, 2],
      [4, 19],
    ])
  })

  it('takes the request before an answer of several turns, not a turn of the answer', () => {
    const history = [
      asked,
      answered,
      message('a2', 'assistant', [textBlock('r2', 'more of the answer')]),
      message('u2', 'user', texts('next', 20)),
    ]
    expect(marksOf(history).at(-1)).toEqual([history.length - 1, 19])
    expect(marksOf(history)[0]).toEqual([0, 1])
  })

  describe('the end of the definition', () => {
    const MARK = { type: 'ephemeral', ttl: '1h' }
    const marksIn = (value: unknown): number =>
      JSON.stringify(value).split('"cache_control"').length - 1

    it('is marked on the last block of the system and the last tool, so another conversation reads them', () => {
      const system = [textBlock('s1', 'who you are'), textBlock('s2', 'how you work')]
      const tools = [tool('get_weather'), tool('get_time')]
      const sent = body(encode(record, { system, messages: [asked], tools }))
      expect(sent.system).toEqual([
        { type: 'text', text: 'who you are' },
        { type: 'text', text: 'how you work', cache_control: MARK },
      ])
      expect((sent.tools as object[]).map(item => 'cache_control' in item)).toEqual([false, true])
    })

    it('is not marked when the request has no system', () => {
      const sent = body(
        encode(record, { system: [], messages: [asked], tools: [tool('get_weather')] }),
      )
      expect(Object.hasOwn(sent, 'system')).toBe(false)
      // The end of the request and the end of the tools.
      expect(marksIn(sent)).toBe(2)
    })

    it('leaves a request with three marks at most: the definition, the request before, this request', () => {
      const system = [textBlock('s1', 'who you are')]
      const messages = [asked, answered, message('u2', 'user', texts('next', 40))]
      expect(marksIn(body(encode(record, { system, messages })))).toBe(3)
    })

    it('is not marked for a record whose upstream does not cache by marks', () => {
      const plain = messagesRecord({ wire: { ...messagesRecord().wire, cache: { kind: 'none' } } })
      const system = [textBlock('s1', 'who you are')]
      expect(marksIn(body(encode(plain, { system, messages: [asked] })))).toBe(0)
    })
  })

  it('is the end alone when no request came before, however many parts the first turn has', () => {
    expect(marksOf([message('u1', 'user', texts('first', 30))])).toEqual([[0, 29]])
  })
})

describe('encode: an output schema', () => {
  const schema = (record: MessagesRecord) => ({
    supplier: adapterOf(record),
    applied: { kind: 'output-schema', value: OUTPUT_SCHEMA },
    origin: { kind: 'default', source: adapterOf(record) },
  })

  it('is written the way this interface constrains a reply to a schema', () => {
    const record = messagesRecord()
    const parsed = body(encode(record, { parameterAdoptions: [schema(record)] }))
    expect(parsed.output_config).toEqual({ format: { type: 'json_schema', schema: PLAIN_SCHEMA } })
    const both = encode(record, { parameterAdoptions: [effort(record, 'high'), schema(record)] })
    expect(body(both).output_config).toEqual({
      effort: 'high',
      format: { type: 'json_schema', schema: PLAIN_SCHEMA },
    })
    expect(parsed.tools).toBeUndefined()
  })

  it('is refused before anything is sent where the record does not support it', () => {
    const base = messagesRecord()
    const record = messagesRecord({
      parameters: { ...base.parameters, 'output-schema': { support: 'unsupported' } },
    })
    expect(encode(record, { parameterAdoptions: [schema(record)] })).toEqual({
      failure: { kind: 'unsupported', field: 'output-schema', adapter: adapterOf(record) },
    })
  })
})

describe('encode: the conversation', () => {
  it('writes carried thinking first, then text and tool uses; results of one turn go back in one user message', () => {
    const parsed = body(
      encode(UNBOUND, { messages: answered(UNBOUND), tools: [tool('get_weather')] }),
    )
    expect(parsed.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'weather in Oslo?' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'plan the call', signature: 'sig-1' },
          { type: 'text', text: 'checking' },
          { type: 'tool_use', id: 'call-1', name: 'get_weather', input: { q: 'x' } },
          { type: 'tool_use', id: 'call-2', name: 'get_weather', input: { q: 'x' } },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'call-1',
            content: [{ type: 'text', text: 'sunny' }],
          },
          {
            type: 'tool_result',
            tool_use_id: 'call-2',
            content: [
              {
                type: 'image',
                source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' },
              },
            ],
          },
        ],
      },
      { role: 'user', content: [{ type: 'text', text: 'context.window-usage: 2% used' }] },
    ])
    expect(parsed.tools).toEqual([
      { name: 'get_weather', description: 'get_weather tool', input_schema: { type: 'object' } },
    ])
    expect(parsed.tool_choice).toEqual({ type: 'auto' })
  })

  it('does not carry reasoning state of another format, and says so', () => {
    const record = messagesRecord({
      ...UNBOUND,
      replay: { ...UNBOUND.replay, formats: { produces: 'other-v1', accepts: ['other-v1'] } },
    })
    const messages = answered(UNBOUND)
    const outcome = encode(record, { messages, tools: [tool('get_weather')] })
    const assistant = (body(outcome).messages as { content: { type: string }[] }[])[1]
    expect(assistant?.content.map(part => part.type)).toEqual(['text', 'tool_use', 'tool_use'])
    if (!('ok' in outcome)) throw new Error('encode')
    expect(outcome.ok.diagnostics).toMatchObject([{ kind: 'replay-omitted', reason: 'format' }])
  })

  it('does not carry reasoning state recorded without a prefix to a model that binds it', () => {
    const outcome = encode(messagesRecord(), {
      messages: answered(messagesRecord()),
      tools: [tool('get_weather')],
    })
    if (!('ok' in outcome)) throw new Error('encode')
    expect(outcome.ok.diagnostics).toMatchObject([{ kind: 'replay-omitted', reason: 'no-prefix' }])
    expect(writeJsonText(outcome.ok.body)).not.toContain('sig-1')
  })
})

describe('encode: what an assistant turn sends back', () => {
  const asked = message('u1', 'user', [textBlock('b1', 'weather in Oslo?')])
  const after = (blocks: readonly unknown[]) =>
    blocks.flatMap(block => {
      const call = block as { kind: string; callId?: string }
      return call.kind === 'tool_call_unparsed' && call.callId !== undefined
        ? [message('r1', 'tool', [resultBlock('x1', call.callId), textBlock('x2', 'done')])]
        : []
    })
  const turn = (blocks: readonly unknown[], extra: object = {}) =>
    encode(UNBOUND, {
      messages: [
        asked,
        message('a1', 'assistant', blocks, extra),
        ...after(blocks),
        message('u2', 'user', [textBlock('b2', 'go on')]),
      ],
    })
  const sent = (outcome: ReturnType<typeof encode>) =>
    (body(outcome).messages as { role: string; content: unknown[] }[]).slice(1, 2)

  it('leaves out a block the model must not see', () => {
    expect(
      sent(turn([textBlock('t1', 'for the person', false), textBlock('t2', 'shown')])),
    ).toEqual([{ role: 'assistant', content: [{ type: 'text', text: 'shown' }] }])
  })

  it('sends a turn that carries only reasoning state', () => {
    const outcome = turn([stateBlock('s1', SIGNED)], {
      replay: { scope: SCOPE, format: UNBOUND.replay.formats.produces, at: [0] },
    })
    expect(sent(outcome)).toEqual([
      {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'plan the call', signature: 'sig-1' }],
      },
    ])
  })

  it('sends arguments that are not an object as an empty object, and an object as written', () => {
    const unparsed = (raw: string) => ({
      kind: 'tool_call_unparsed',
      id: 'c1',
      visibility: { toHuman: true, toModel: true },
      callId: 'call-1',
      name: 'lookup',
      raw,
    })
    const input = (raw: string) =>
      (sent(turn([unparsed(raw)]))[0]?.content[0] as { input?: unknown } | undefined)?.input
    expect(input('[1,2]')).toEqual({})
    expect(input('7')).toEqual({})
    expect(input('{"q":"x"}')).toEqual({ q: 'x' })
  })

  it('refuses a turn with content the model cannot take', () => {
    expect(turn([textBlock('t1', 'look'), imageBlock('i1', 'image/x-unknown')])).toMatchObject({
      failure: {},
    })
  })
})

describe('encode: what the model does not accept is refused before anything is sent', () => {
  const lastAssistant = [
    message('u1', 'user', [textBlock('b1', 'hi')]),
    message('a1', 'assistant', [textBlock('t1', 'prefill')]),
  ]

  it.each([
    ['a forced tool call', { toolChoice: 'required', tools: [tool('get_weather')] }, 'toolChoice'],
    [
      'a named tool',
      { toolChoice: { name: 'get_weather' }, tools: [tool('get_weather')] },
      'toolChoice',
    ],
    ['a conversation that ends with the assistant', { messages: lastAssistant }, '/messages/1'],
  ])('refuses %s', (_case, parts, field) => {
    const record = messagesRecord()
    expect(encode(record, parts as RequestParts)).toEqual({
      failure: { kind: 'unsupported', field, adapter: adapterOf(record) },
    })
  })

  it('refuses effort none where the record maps it unsupported', () => {
    const record = messagesRecord()
    expect(encode(record, { parameterAdoptions: [effort(record, 'none')] })).toMatchObject({
      failure: { kind: 'unsupported' },
    })
  })

  it.each([
    ['a forced tool call', 'required', { type: 'any' }],
    ['a named tool', { name: 'get_weather' }, { type: 'tool', name: 'get_weather' }],
  ])('writes %s for a model that accepts it', (_case, toolChoice, json) => {
    const record = messagesRecord({ accepts: { forcedToolChoice: true, endsWithAssistant: false } })
    expect(body(encode(record, { toolChoice, tools: [tool('get_weather')] })).tool_choice).toEqual(
      json,
    )
  })

  it('refuses at binding a record that maps a parameter the interface has no member for', () => {
    const base = messagesRecord()
    const record = messagesRecord({
      parameters: {
        ...base.parameters,
        seed: {
          support: 'supported',
          default: { kind: 'absent' },
          accept: {},
          wire: { field: 'seed' },
        },
      },
    })
    expect(() => bind(record)).toThrow(/no member for seed/)
  })
})

describe('encode: an image by reference', () => {
  const record = messagesRecord()
  const DATA = Buffer.from(PICTURE_BYTES).toString('base64')
  const wire = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: DATA } }
  const encodeWith = (
    parts: RequestParts,
    media: Parameters<PiChatBinding['encode']>[0]['media'],
  ) => {
    const request: LlmModelRequest = fixedRequest(record, parts)
    return bind(record).encode({
      request,
      media,
      declaration: request.declarations[0],
      unaccepted: [],
    })
  }
  const messagesOf = (outcome: ReturnType<typeof encodeWith>) => {
    if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
    return (JSON.parse(writeJsonText(outcome.ok.body)) as { messages: unknown[] }).messages
  }

  it('of a user message is written as the bytes read for it, and its measure goes to the meter', () => {
    const messages = [message('u1', 'user', [textBlock('t1', 'look'), pictureBlock('p1')])]
    const outcome = encodeWith({ messages }, [pictureRead()])
    expect(messagesOf(outcome)).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'look' }, wire] },
    ])
    if (!('ok' in outcome)) throw new Error('encode failed')
    expect(outcome.ok.representation.media).toEqual([pictureRead().measurement])
  })

  it('of a tool result stays in the result it came with', () => {
    const outcome = encodeWith(
      {
        messages: [
          message('u1', 'user', [textBlock('t1', 'shoot')]),
          message('a1', 'assistant', [callBlock('c1', 'call-1', 'screen')]),
          message('r1', 'tool', [resultBlock('y1', 'call-1'), pictureBlock('y2')]),
        ],
        tools: [tool('screen')],
      },
      [pictureRead()],
    )
    expect(messagesOf(outcome).at(-1)).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'call-1', content: [wire] }],
    })
  })

  it('is unsupported at its path when nothing was read for it', () => {
    const messages = [message('u1', 'user', [pictureBlock('p1')])]
    expect(encodeWith({ messages }, [])).toMatchObject({
      failure: { kind: 'unsupported', field: '/messages/0/blocks/0' },
    })
  })

  it('is written as the line saying so when it was left out for the size of the request', () => {
    const request: LlmModelRequest = fixedRequest(record, {
      messages: [message('u1', 'user', [pictureBlock('p1')])],
    })
    const outcome = bind(record).encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set(request.messages.flatMap(each => each.blocks as readonly ContentBlock[])),
    })
    expect(messagesOf(outcome)).toEqual([
      { role: 'user', content: [{ type: 'text', text: MEDIA_OMITTED_TEXT }] },
    ])
  })

  it('a record that takes no image sends none, inline or by reference', () => {
    const blind = messagesRecord({ wire: { ...record.wire, image: null } })
    const encodeBlind = (block: unknown, media: Parameters<typeof encodeWith>[1]) => {
      const request = fixedRequest(blind, { messages: [message('u1', 'user', [block])] })
      const [declaration] = request.declarations
      return bind(blind).encode({ request, media, declaration, unaccepted: [] })
    }
    const unsupported = { failure: { kind: 'unsupported', field: '/messages/0/blocks/0' } }
    expect(encodeBlind(imageBlock('i1'), [])).toMatchObject(unsupported)
    expect(encodeBlind(pictureBlock('p1'), [pictureRead()])).toMatchObject(unsupported)
  })
})

describe('encode: a file by reference, and words kept apart (Messages)', () => {
  const plain = messagesRecord()
  const taking = messagesRecord({ wire: { ...messagesRecord().wire, file: PDF_WIRE } })
  const sent = (
    record: typeof plain,
    parts: RequestParts,
    media: Parameters<PiChatBinding['encode']>[0]['media'],
  ) => {
    const request: LlmModelRequest = fixedRequest(record, parts)
    const outcome = bind(record).encode({
      request,
      media,
      declaration: request.declarations[0],
      unaccepted: [],
    })
    return outcome
  }
  const parsed = (outcome: ReturnType<typeof sent>) => {
    if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
    return JSON.parse(writeJsonText(outcome.ok.body)) as Record<string, unknown>
  }
  const DATA = Buffer.from(DOCUMENT_BYTES).toString('base64')
  const partsOf = (body: Record<string, unknown>) =>
    (body['messages'] as { content?: unknown }[]).flatMap(each =>
      Array.isArray(each.content) ? (each.content as unknown[]) : [],
    )

  it('a PDF the record takes goes as its own file part, and the request asks the gateway to parse it natively', () => {
    const messages = [message('u1', 'user', [textBlock('t1', 'read this'), documentBlock('d1')])]
    const body = parsed(sent(taking, { messages }, [documentRead()]))
    expect(partsOf(body)).toContainEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: DATA },
    })
    expect(body.plugins).toEqual(NATIVE_PARSING)
  })

  it('a file the record does not take is unsupported; a request without a file asks for no parsing', () => {
    const messages = [message('u1', 'user', [documentBlock('d1')])]
    expect(sent(plain, { messages }, [documentRead()])).toMatchObject({
      failure: { kind: 'unsupported', field: '/messages/0/blocks/0' },
    })
    const words = [message('u1', 'user', [textBlock('t1', 'hello')])]
    expect(parsed(sent(taking, { messages: words }, [])).plugins).toBeUndefined()
  })

  it('words kept apart are read back and written as words on any record, with no file and no parsing', () => {
    const messages = [
      message('u1', 'user', [textBlock('t1', 'what does it say?'), wordsBlock('w1')]),
    ]
    const body = parsed(sent(plain, { messages }, [wordsRead()]))
    expect(partsOf(body)).toContainEqual({ type: 'text', text: WORDS_TEXT })
    expect(body.plugins).toBeUndefined()
    expect(sent(plain, { messages }, [])).toMatchObject({ failure: { kind: 'unsupported' } })
  })
})

describe('encode: a reasoning state after a picture this dispatch leaves out', () => {
  const record = messagesRecord()
  const encodeIt = (messages: readonly unknown[], leave: boolean) => {
    const request: LlmModelRequest = fixedRequest(record, { messages })
    const pictures = request.messages.flatMap(each =>
      (each.blocks as readonly ContentBlock[]).filter(block => block.kind === 'image'),
    )
    const outcome = bind(record).encode({
      request,
      media: leave ? [] : [pictureRead()],
      declaration: request.declarations[0],
      unaccepted: [],
      ...(leave ? { omitted: new Set(pictures) } : {}),
    })
    if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
    return outcome.ok
  }
  const asked = message('u1', 'user', [pictureBlock('p1'), textBlock('b1', 'what is in it?')])
  const produced = encodeIt([asked], false).replayPrefix
  const reply = message(
    'a1',
    'assistant',
    [thinkingBlock('k1', 'a red square'), stateBlock('s1', SIGNED), textBlock('t1', 'red')],
    { replay: { scope: SCOPE, format: record.replay.formats.produces, at: [1], prefix: produced } },
  )
  const history = [asked, reply, message('u2', 'user', [textBlock('b2', 'and now?')])]

  it('carries it while the picture before it still goes out', () => {
    const sent = encodeIt(history, false)
    expect(sent.carried).toEqual([
      { message: `msg_${'a1'.padEnd(22, '0')}`, at: 'messages.1.content.0' },
    ])
    expect(writeJsonText(sent.body)).toContain('sig-1')
  })

  it('leaves it out once the picture before it is left out, and says the history before it changed', () => {
    const sent = encodeIt(history, true)
    expect(sent.carried).toEqual([])
    expect(writeJsonText(sent.body)).not.toContain('sig-1')
    expect(sent.diagnostics).toMatchObject([{ kind: 'replay-omitted', reason: 'prefix-history' }])
  })
})

describe('encode: a file left out for the size of the request (#2483)', () => {
  it('is written as the line naming its kind, without reading a medium for it', () => {
    const record = messagesRecord()
    const request: LlmModelRequest = fixedRequest(record, {
      messages: [message('u1', 'user', [documentBlock('d1')])],
    })
    const outcome = bind(record).encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set(request.messages.flatMap(each => each.blocks as readonly ContentBlock[])),
    })
    expect((body(outcome).messages as { content?: unknown }[]).at(-1)?.content).toEqual([
      { type: 'text', text: FILE_OMITTED_TEXT },
    ])
  })
})
