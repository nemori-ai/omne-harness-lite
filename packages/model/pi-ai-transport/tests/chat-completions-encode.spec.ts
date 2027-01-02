import type { ContentBlock } from '@omne-harness/content-block'
import { createHash } from 'node:crypto'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { LlmModelRequest, ReplayDeclaration } from '@omne-harness/model-contract'
import type { TransportDispatch } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import {
  bindChatCompletions,
  type ChatCompletionsRecord,
  type GatewayParam,
  type VendorHooks,
} from '../src/chat-completions/index.ts'
import { composeFamilies, defineFamily, type PiChatBinding } from '../src/index.ts'
import { FILE_OMITTED_TEXT, MEDIA_OMITTED_TEXT, SOUND_OMITTED_TEXT } from '../src/media-fit.ts'
import {
  EXTENSION,
  LIMITS,
  FORMAT,
  OWNER,
  SCOPE,
  callBlock,
  engineProbe,
  fixedRequest,
  imageBlock,
  message,
  PICTURE,
  PICTURE_BYTES,
  pictureBlock,
  pictureRead,
  resultBlock,
  SPEECH,
  SPEECH_BYTES,
  speechBlock,
  speechRead,
  stateBlock,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
  thinkingBlock,
  tool,
  declarationOf,
  type EngineProbe,
  type RequestParts,
  DOCUMENT,
  DOCUMENT_BYTES,
  documentBlock,
  documentRead,
  NATIVE_PARSING,
  PDF_WIRE,
  WORDS_TEXT,
  wordsBlock,
  wordsRead,
} from './support/chat-record.ts'

function bind(
  record: ChatCompletionsRecord = testRecord(),
  probe: EngineProbe = engineProbe(),
  hooks: VendorHooks = testHooks(probe),
): PiChatBinding {
  return bindChatCompletions({
    record,
    supplier: supplierOf(record),
    hooks,
    meter: testMeter(record, probe),
    limits: LIMITS,
    release: async () => {
      probe.released += 1
    },
  })
}

type Media = Parameters<PiChatBinding['encode']>[0]['media']
function inputOf(
  request: LlmModelRequest,
  unaccepted: TransportDispatch['unaccepted'] = [],
  media: Media = [],
) {
  return { request, media, declaration: request.declarations[0], unaccepted }
}

function encode(record: ChatCompletionsRecord, parts: RequestParts = {}, probe = engineProbe()) {
  return bind(record, probe).encode(inputOf(fixedRequest(record, parts)))
}

function body(outcome: ReturnType<typeof encode>): Record<string, unknown> {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  const parsed: unknown = JSON.parse(writeJsonText(outcome.ok.body))
  if (typeof parsed !== 'object' || parsed === null) throw new Error('body is not an object')
  return Object.fromEntries(Object.entries(parsed))
}

function messagesOf(outcome: ReturnType<typeof encode>): unknown {
  return body(outcome).messages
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

const adapterOf = (record: ChatCompletionsRecord) => supplierOf(record).adoption

describe('encode: the body', () => {
  it('writes sorted-key JSON with the route model, the pinned provider, stream and the fixed fields', () => {
    const record = testRecord()
    const outcome = encode(record, {
      system: [textBlock('s1', 'be brief')],
      parameterAdoptions: [
        {
          supplier: adapterOf(record),
          applied: { kind: 'max-output-tokens', value: '1000' },
          origin: { kind: 'default', source: adapterOf(record) },
        },
        {
          supplier: adapterOf(record),
          applied: { kind: 'reasoning-effort', value: 'max' },
          origin: { kind: 'default', source: adapterOf(record) },
        },
      ],
    })
    if (!('ok' in outcome)) throw new Error('encode failed')
    expect(writeJsonText(outcome.ok.body)).toBe(
      '{"max_tokens":1000,"messages":[{"content":"be brief","role":"developer"},' +
        '{"content":"hello","role":"user"}],"model":"lab/model-a",' +
        '"provider":{"allow_fallbacks":false,"order":["Lab"],"require_parameters":true},' +
        '"reasoning":{"effort":"xhigh"},"store":false,"stream":true}',
    )
  })

  it('writes the gateway effort max where the record maps it', () => {
    const base = testRecord()
    const rule = base.parameters['reasoning-effort']
    if (rule.support !== 'supported') throw new Error('the test record supports reasoning effort')
    const record = testRecord({
      parameters: {
        ...base.parameters,
        'reasoning-effort': {
          ...rule,
          wire: {
            ...rule.wire,
            max: { field: 'reasoning.effort', value: 'max' },
          },
        },
      },
    })
    const effort = {
      supplier: adapterOf(record),
      applied: { kind: 'reasoning-effort', value: 'max' },
      origin: { kind: 'default', source: adapterOf(record) },
    }
    expect(body(encode(record, { parameterAdoptions: [effort] })).reasoning).toEqual({
      effort: 'max',
    })
  })

  it('writes no usage switch and no member outside the gateway vocabulary', () => {
    const keys = Object.keys(body(encode(testRecord())))
    expect(keys).not.toContain('stream_options')
    expect(keys).not.toContain('usage')
  })

  it('writes only the planned values of this supplier', () => {
    const record = testRecord()
    const other = { ...adapterOf(record), name: 'other' }
    const parsed = body(
      encode(record, {
        parameterAdoptions: [
          {
            supplier: other,
            applied: { kind: 'temperature', value: 0.3 },
            origin: { kind: 'default', source: other },
          },
        ],
      }),
    )
    expect(parsed).not.toHaveProperty('temperature')
  })

  it('refuses two applied values for one field as invalid, never throws', () => {
    const record = testRecord()
    const planned = {
      supplier: adapterOf(record),
      applied: { kind: 'max-output-tokens', value: '1000' },
      origin: { kind: 'default', source: adapterOf(record) },
    }
    expect(encode(record, { parameterAdoptions: [planned, planned] })).toEqual({
      failure: { kind: 'invalid', field: 'parameterAdoptions', reason: 'repeated' },
    })
  })

  it('refuses an applied value that the record cannot write', () => {
    const record = testRecord()
    const outcome = encode(record, {
      parameterAdoptions: [
        {
          supplier: adapterOf(record),
          applied: { kind: 'seed', value: '1' },
          origin: { kind: 'default', source: adapterOf(record) },
        },
      ],
    })
    expect(outcome).toEqual({
      failure: { kind: 'unsupported', field: 'seed', adapter: adapterOf(record) },
    })
  })

  it('computes requestBytes from the bytes that the transport sends', () => {
    const outcome = encode(testRecord(), {
      messages: [message('u1', 'user', [textBlock('b1', 'héllo 世界')])],
    })
    if (!('ok' in outcome)) throw new Error('encode failed')
    expect(outcome.ok.representation.requestBytes).toBe(
      String(Buffer.byteLength(writeJsonText(outcome.ok.body), 'utf8')),
    )
  })
})

describe('encode: an output schema', () => {
  const schema = (record: ChatCompletionsRecord) => ({
    supplier: adapterOf(record),
    applied: { kind: 'output-schema', value: OUTPUT_SCHEMA },
    origin: { kind: 'default', source: adapterOf(record) },
  })

  it('is written the way this interface constrains a reply to a schema', () => {
    const record = testRecord()
    const parsed = body(encode(record, { parameterAdoptions: [schema(record)] }))
    expect(parsed.response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: 'output', strict: true, schema: PLAIN_SCHEMA },
    })
    expect(parsed.tools).toBeUndefined()
  })

  describe('beside tools, where holding a reply to it would leave no tool to call', () => {
    const base = testRecord()
    const record = testRecord({
      wire: {
        ...base.wire,
        roles: { instruction: 'system', reminder: 'user' },
        reminderTag: 'system-reminder',
      },
    })
    const history = [message('u1', 'user', [textBlock('b1', 'check it')])]
    const asked = { parameterAdoptions: [schema(record)], messages: history }
    const before = messagesOf(encode(record, { messages: history })) as readonly unknown[]

    it('tells the schema in a last message of the system, counted with the request, and holds the reply to nothing', () => {
      const probe = engineProbe()
      const parsed = body(encode(record, { ...asked, tools: [tool('lookup')] }, probe))
      expect(parsed.response_format).toBeUndefined()
      const messages = parsed.messages as readonly { role: string; content: string }[]
      expect(messages.slice(0, -1)).toEqual(before)
      const told = messages.at(-1)
      expect(told?.role).toBe('user')
      const schemaText = told?.content.split('\n').at(-2) ?? ''
      expect(JSON.parse(schemaText)).toEqual(PLAIN_SCHEMA)
      expect(JSON.stringify(probe.views[0]?.turns.at(-1)?.blocks)).toContain('one JSON value')
    })

    it.each([
      ['without tools', {}],
      ['when no tool may be called', { tools: [tool('lookup')], toolChoice: 'none' }],
    ] as const)('holds the reply to it %s', (_when, more) => {
      const parsed = body(encode(record, { ...asked, ...more }))
      expect(parsed.response_format).toMatchObject({ type: 'json_schema' })
      expect(parsed.messages).toEqual(before)
    })

    it('sends every other parameter as it would without it', () => {
      const bound = {
        supplier: adapterOf(record),
        applied: { kind: 'max-output-tokens', value: '1000' },
        origin: { kind: 'default', source: adapterOf(record) },
      }
      const tools = [tool('lookup')]
      const plain = body(encode(record, { parameterAdoptions: [bound], tools }))
      const both = [bound, ...asked.parameterAdoptions]
      const told = body(encode(record, { ...asked, parameterAdoptions: both, tools }))
      expect({ ...told, messages: null }).toEqual({ ...plain, messages: null })
      expect(JSON.stringify(plain)).toContain('1000')
    })

    it('says nothing of it when none is asked for', () => {
      const parsed = body(encode(record, { messages: history, tools: [tool('lookup')] }))
      expect(parsed.response_format).toBeUndefined()
      expect(parsed.messages).toEqual(before)
    })
  })

  it('is refused before anything is sent where the record does not support it', () => {
    const base = testRecord()
    const record = testRecord({
      parameters: { ...base.parameters, 'output-schema': { support: 'unsupported' } },
    })
    expect(encode(record, { parameterAdoptions: [schema(record)] })).toEqual({
      failure: { kind: 'unsupported', field: 'output-schema', adapter: adapterOf(record) },
    })
  })
})

describe('encode: roles and content', () => {
  const history = [
    message('r1', 'system_reminder', [textBlock('b2', 'remember')]),
    message('i1', 'tool_internal', [textBlock('b3', 'internal')]),
    message('u1', 'user', [textBlock('b4', 'hidden', false), textBlock('b5', 'visible')]),
  ]

  it('maps the instruction and the reminder by the record roles; tool_internal and hidden blocks stay out', () => {
    const messages = messagesOf(
      encode(testRecord(), { system: [textBlock('s1', 'rules')], messages: history }),
    )
    expect(messages).toEqual([
      { role: 'developer', content: 'rules' },
      { role: 'user', content: 'remember' },
      { role: 'user', content: 'visible' },
    ])
  })

  it('wraps system_reminder text blocks in the declared reminderTag on both the wire and the meter view, leaving user blocks plain', () => {
    const record = testRecord({
      wire: {
        ...testRecord().wire,
        roles: { instruction: 'system', reminder: 'user' },
        reminderTag: 'system-reminder',
      } as ChatCompletionsRecord['wire'],
    })
    const probe = engineProbe()
    const messagesWithImage = [
      message('r1', 'system_reminder', [textBlock('b2', 'remember'), imageBlock('bi')]),
      ...history.slice(1),
    ]
    const request = fixedRequest(record, {
      system: [textBlock('s1', 'rules')],
      messages: messagesWithImage,
    })
    const messages = messagesOf(
      encode(record, { system: [textBlock('s1', 'rules')], messages: messagesWithImage }, probe),
    )
    expect(messages).toEqual([
      { role: 'system', content: 'rules' },
      {
        role: 'user',
        content: [
          { type: 'text', text: '<system-reminder>\nremember\n</system-reminder>' },
          {
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'auto' },
          },
        ],
      },
      { role: 'user', content: 'visible' },
    ])
    expect(probe.views[0]?.turns).toEqual([
      {
        message: request.messages[0]?.id,
        role: 'user',
        blocks: [
          {
            kind: 'text',
            id: 'b2',
            visibility: { toHuman: true, toModel: true },
            text: '<system-reminder>\nremember\n</system-reminder>',
          },
          request.messages[0]?.blocks[1],
        ],
        replay: { kind: 'none' },
      },
      {
        message: request.messages[2]?.id,
        role: 'user',
        blocks: [
          {
            kind: 'text',
            id: 'b5',
            visibility: { toHuman: true, toModel: true },
            text: 'visible',
          },
        ],
        replay: { kind: 'none' },
      },
    ])
  })

  it('writes every content as an array of parts when the record says parts', () => {
    const record = testRecord({
      wire: {
        ...testRecord().wire,
        content: 'parts',
        roles: { instruction: 'system', reminder: 'system' },
      },
    })
    const messages = messagesOf(
      encode(record, { system: [textBlock('s1', 'rules')], messages: history.slice(0, 1) }),
    )
    expect(messages).toEqual([
      { role: 'system', content: [{ type: 'text', text: 'rules' }] },
      { role: 'system', content: [{ type: 'text', text: 'remember' }] },
    ])
  })

  it('writes a content of several parts as an array even when compact', () => {
    const messages = messagesOf(
      encode(testRecord(), {
        messages: [message('u1', 'user', [textBlock('b1', 'a'), imageBlock('b2')])],
      }),
    )
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'a' },
          {
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'auto' },
          },
        ],
      },
    ])
  })

  it('writes empty text parts as they are, and leaves out a message whose every block is hidden', () => {
    const messages = messagesOf(
      encode(testRecord(), {
        system: [textBlock('s1', '')],
        messages: [
          message('u1', 'user', [textBlock('b1', '')]),
          message('a1', 'assistant', [textBlock('b2', ''), textBlock('b3', 'x')]),
          message('u2', 'user', [textBlock('b4', 'hidden', false)]),
          message('u3', 'user', [textBlock('b5', 'next')]),
        ],
      }),
    )
    expect(messages).toEqual([
      { role: 'developer', content: '' },
      { role: 'user', content: '' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '' },
          { type: 'text', text: 'x' },
        ],
      },
      { role: 'user', content: 'next' },
    ])
  })

  it('refuses an image when the record takes none or not its media type', () => {
    const record = testRecord()
    const path = '/messages/0/blocks/0'
    const noImages = testRecord({ wire: { ...record.wire, image: null } })
    const gif = [message('u1', 'user', [imageBlock('b1', 'image/gif')])]
    expect(encode(noImages, { messages: [message('u1', 'user', [imageBlock('b1')])] })).toEqual({
      failure: { kind: 'unsupported', field: path, adapter: adapterOf(noImages) },
    })
    expect(encode(record, { messages: gif })).toEqual({
      failure: { kind: 'unsupported', field: path, adapter: adapterOf(record) },
    })
  })
})

describe('encode: tool calls and results', () => {
  const longId = 'toolu|' + 'x'.repeat(80)
  const hashed = `call_${createHash('sha256').update(longId).digest('base64url').slice(0, 32)}`

  it('keeps a valid call id, normalizes any other, and writes the tool message with the same id', () => {
    const probe = engineProbe()
    const messages = messagesOf(
      encode(
        testRecord(),
        {
          messages: [
            message('u1', 'user', [textBlock('b1', 'go')]),
            message('a1', 'assistant', [callBlock('c1', 'call_ok'), callBlock('c2', longId)]),
            message('t1', 'tool', [resultBlock('r1', 'call_ok'), textBlock('b2', 'one')]),
            message('t2', 'tool', [resultBlock('r2', longId), textBlock('b3', 'two')]),
          ],
        },
        probe,
      ),
    )
    const meteredIds = probe.views[0]?.turns.flatMap(turn =>
      turn.blocks.flatMap(block => ('callId' in block ? [block.callId] : [])),
    )
    expect(meteredIds).toEqual(['call_ok', hashed, 'call_ok', hashed])
    expect(messages).toEqual([
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'call_ok', type: 'function', function: { name: 'lookup', arguments: '{"q":"x"}' } },
          { id: hashed, type: 'function', function: { name: 'lookup', arguments: '{"q":"x"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_ok', content: 'one' },
      { role: 'tool', tool_call_id: hashed, content: 'two' },
    ])
  })

  it('projects a tool_result group the same as one without it, byte for byte', () => {
    const withGroup = {
      ...(resultBlock('r1', 'call_ok') as Record<string, unknown>),
      group: 'browser:read:1.1:text:page',
    }
    const plain = encode(
      testRecord(),
      {
        messages: [
          message('a1', 'assistant', [callBlock('c1', 'call_ok')]),
          message('t1', 'tool', [resultBlock('r1', 'call_ok'), textBlock('b2', 'one')]),
        ],
      },
      engineProbe(),
    )
    const grouped = encode(
      testRecord(),
      {
        messages: [
          message('a1', 'assistant', [callBlock('c1', 'call_ok')]),
          message('t1', 'tool', [withGroup, textBlock('b2', 'one')]),
        ],
      },
      engineProbe(),
    )
    expect(JSON.stringify(messagesOf(grouped))).toBe(JSON.stringify(messagesOf(plain)))
    expect(JSON.stringify(messagesOf(grouped))).not.toContain('browser:read')
  })

  it('moves the images of a run of tool results into one user message after the run', () => {
    const messages = messagesOf(
      encode(testRecord(), {
        messages: [
          message('a1', 'assistant', [callBlock('c1', 'call_a'), callBlock('c2', 'call_b')]),
          message('t1', 'tool', [resultBlock('r1', 'call_a'), imageBlock('b1')]),
          message('t2', 'tool', [
            resultBlock('r2', 'call_b'),
            textBlock('b2', 'ok'),
            imageBlock('b3'),
          ]),
        ],
      }),
    )
    const image = {
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'auto' },
    }
    expect(messages).toEqual([
      expect.objectContaining({ role: 'assistant' }),
      { role: 'tool', tool_call_id: 'call_a', content: '' },
      { role: 'tool', tool_call_id: 'call_b', content: 'ok' },
      { role: 'user', content: [image, image] },
    ])
  })

  describe('an image by reference', () => {
    const record = testRecord()
    const encodeWith = (parts: RequestParts, media: Media) =>
      bind(record, engineProbe()).encode(inputOf(fixedRequest(record, parts), [], media))
    const DATA = Buffer.from(PICTURE_BYTES).toString('base64')
    const wire = (mime = 'image/png') => ({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${DATA}`, detail: 'auto' },
    })

    it('is written as the bytes read for it, and the measure of what was read goes to the meter', () => {
      const outcome = encodeWith(
        { messages: [message('u1', 'user', [textBlock('b1', 'a'), pictureBlock('b2')])] },
        [pictureRead()],
      )
      expect(messagesOf(outcome)).toEqual([
        { role: 'user', content: [{ type: 'text', text: 'a' }, wire()] },
      ])
      if (!('ok' in outcome)) throw new Error('encode failed')
      expect(outcome.ok.representation).toMatchObject({
        kind: 'materialized',
        media: [pictureRead().measurement],
      })
    })

    it('is written with the media type of the version that was read, not of the original', () => {
      const tiff = { ...PICTURE, mediaType: 'image/tiff' }
      const outcome = encodeWith(
        { messages: [message('u1', 'user', [pictureBlock('b1', tiff)])] },
        [pictureRead(tiff, 'image/png')],
      )
      expect(messagesOf(outcome)).toEqual([{ role: 'user', content: [wire('image/png')] }])
    })

    it('of a tool result moves into the user message after the run, like an inline one', () => {
      const outcome = encodeWith(
        {
          messages: [
            message('a1', 'assistant', [callBlock('c1', 'call_a')]),
            message('t1', 'tool', [resultBlock('r1', 'call_a'), pictureBlock('b1')]),
          ],
        },
        [pictureRead()],
      )
      expect(messagesOf(outcome)).toEqual([
        expect.objectContaining({ role: 'assistant' }),
        { role: 'tool', tool_call_id: 'call_a', content: '' },
        { role: 'user', content: [wire()] },
      ])
    })

    it('that the same request refers to twice is written twice from one read', () => {
      const messages = [
        message('u1', 'user', [pictureBlock('b1')]),
        message('u2', 'user', [pictureBlock('b2')]),
      ]
      const outcome = encodeWith({ messages }, [pictureRead()])
      expect(messagesOf(outcome)).toEqual([
        { role: 'user', content: [wire()] },
        { role: 'user', content: [wire()] },
      ])
      if (!('ok' in outcome)) throw new Error('encode failed')
      expect(outcome.ok.representation.media).toHaveLength(2)
    })

    it.each([
      ['nothing was read for it', [] as Media],
      ['what was read is of a type the model does not take', [pictureRead(PICTURE, 'image/gif')]],
    ])('is unsupported at its path when %s', (_, media) => {
      const messages = [message('u1', 'user', [textBlock('b1', 'a'), pictureBlock('b2')])]
      expect(encodeWith({ messages }, media)).toEqual({
        failure: { kind: 'unsupported', field: '/messages/0/blocks/1', adapter: adapterOf(record) },
      })
    })

    it('is unsupported when the record takes no image, and so is a voice or a file by reference', () => {
      const noImages = testRecord({ wire: { ...record.wire, image: null } })
      const messages = [message('u1', 'user', [pictureBlock('b1')])]
      const refused = bind(noImages, engineProbe()).encode(
        inputOf(fixedRequest(noImages, { messages }), [], [pictureRead()]),
      )
      expect(refused).toMatchObject({
        failure: { kind: 'unsupported', field: '/messages/0/blocks/0' },
      })
      for (const kind of ['voice', 'file']) {
        const other = [message('u1', 'user', [pictureBlock('b1', PICTURE, { kind })])]
        expect(encodeWith({ messages: other }, [pictureRead()])).toMatchObject({
          failure: { kind: 'unsupported', field: '/messages/0/blocks/0' },
        })
      }
    })
  })

  describe('a voice by reference', () => {
    const plain = testRecord()
    const record = testRecord({
      wire: { ...plain.wire, voice: { formats: { 'audio/wav': 'wav' } } },
    })
    const encodeWith = (parts: RequestParts, media: Media, at = record) =>
      bind(at, engineProbe()).encode(inputOf(fixedRequest(at, parts), [], media))
    const heard = {
      type: 'input_audio',
      input_audio: { data: Buffer.from(SPEECH_BYTES).toString('base64'), format: 'wav' },
    }

    it('is written as input_audio from the bytes read for it, named by the format of the record', () => {
      const outcome = encodeWith(
        { messages: [message('u1', 'user', [textBlock('b1', 'hear this'), speechBlock('b2')])] },
        [speechRead()],
      )
      expect(messagesOf(outcome)).toEqual([
        { role: 'user', content: [{ type: 'text', text: 'hear this' }, heard] },
      ])
      if (!('ok' in outcome)) throw new Error('encode failed')
      expect(outcome.ok.representation).toMatchObject({
        kind: 'materialized',
        media: [speechRead().measurement],
      })
    })

    it('is written with the format of the version that was read, not of the original', () => {
      const mpeg = { ...SPEECH, mediaType: 'audio/mpeg' }
      const outcome = encodeWith({ messages: [message('u1', 'user', [speechBlock('b1', mpeg)])] }, [
        speechRead(mpeg, 'audio/wav'),
      ])
      expect(messagesOf(outcome)).toEqual([{ role: 'user', content: [heard] }])
    })

    it('is unsupported when nothing was read for it, and an inline voice is unsupported', () => {
      const field = '/messages/0/blocks/0'
      expect(
        encodeWith({ messages: [message('u1', 'user', [speechBlock('b1')])] }, []),
      ).toMatchObject({ failure: { kind: 'unsupported', field } })
      const inline = {
        kind: 'voice',
        id: 'b1',
        visibility: { toHuman: true, toModel: true },
        mediaType: 'audio/wav',
        inline: 'UklGRg==',
      }
      expect(
        encodeWith({ messages: [message('u1', 'user', [inline])] }, [speechRead()]),
      ).toMatchObject({ failure: { kind: 'unsupported', field } })
    })

    it('is unsupported when the record takes no voice, when what was read has no format there, and in a tool result', () => {
      const messages = [message('u1', 'user', [speechBlock('b1')])]
      const field = '/messages/0/blocks/0'
      expect(encodeWith({ messages }, [speechRead()], plain)).toMatchObject({
        failure: { kind: 'unsupported', field },
      })
      const mpeg = { ...SPEECH, mediaType: 'audio/mpeg' }
      expect(
        encodeWith({ messages: [message('u1', 'user', [speechBlock('b1', mpeg)])] }, [
          speechRead(mpeg),
        ]),
      ).toMatchObject({ failure: { kind: 'unsupported', field } })
      const inResult = [
        message('a1', 'assistant', [callBlock('c1', 'call_a')]),
        message('t1', 'tool', [resultBlock('r1', 'call_a'), speechBlock('b1')]),
      ]
      expect(encodeWith({ messages: inResult }, [speechRead()])).toMatchObject({
        failure: { kind: 'unsupported', field: '/messages/1/blocks/1' },
      })
    })
  })

  it('requires a tool while rejecting a named choice on the same endpoint', () => {
    const record = testRecord({ accepts: { forcedToolChoice: true, namedToolChoice: false } })
    const tools = [tool('lookup')]
    expect(encode(record, { tools, toolChoice: 'required' })).toHaveProperty('ok')
    expect(encode(record, { tools, toolChoice: { name: 'lookup' } })).toMatchObject({
      failure: { kind: 'unsupported', field: 'toolChoice' },
    })
  })

  it('a record that refuses a forced tool choice answers unsupported for required and for one named tool; auto and none still go', () => {
    const refusing = testRecord({ accepts: { forcedToolChoice: false } })
    const tools = [tool('lookup')]
    for (const toolChoice of ['required', { name: 'lookup' }] as const)
      expect(encode(refusing, { tools, toolChoice })).toMatchObject({
        failure: { kind: 'unsupported', field: 'toolChoice' },
      })
    for (const toolChoice of ['auto', 'none'] as const)
      expect(body(encode(refusing, { tools, toolChoice }))['tool_choice']).toBe(toolChoice)
    expect(body(encode(testRecord(), { tools, toolChoice: 'required' }))['tool_choice']).toBe(
      'required',
    )
  })

  it('a binding gives each referenced medium the types and the byte limit of its kind', () => {
    const plain = testRecord()
    const reference = (mediaType: string) => ({ ...PICTURE, mediaType })
    const limitsOf = (record: ChatCompletionsRecord) =>
      bindChatCompletions({
        record,
        supplier: supplierOf(record),
        hooks: testHooks(engineProbe()),
        meter: testMeter(record, engineProbe()),
        limits: LIMITS,
        imageBytes: 100,
        voiceBytes: 200,
        release: async () => undefined,
      }).mediaLimits
    const both = limitsOf(
      testRecord({ wire: { ...plain.wire, voice: { formats: { 'audio/wav': 'wav' } } } }),
    )
    expect(both(reference('image/png'))).toEqual({
      mediaTypes: ['image/png'],
      maxBytes: 100,
      image: { maxWidth: 2000, maxHeight: 2000 },
      fewestBytes: true,
    })
    expect(both(reference('audio/mpeg'))).toEqual({
      mediaTypes: ['audio/wav'],
      maxBytes: 200,
      image: null,
    })
    expect(both(reference('application/pdf'))).toBeNull()
    expect(limitsOf(plain)(reference('audio/wav'))).toBeNull()
    expect(
      limitsOf(testRecord({ wire: { ...plain.wire, image: null } }))(reference('image/png')),
    ).toBeNull()
  })

  it('refuses a call without a result, and a result without a call, as invalid', () => {
    const record = testRecord()
    expect(
      encode(record, {
        messages: [message('a1', 'assistant', [textBlock('b1', 'x'), callBlock('c1', 'call_a')])],
      }),
    ).toEqual({
      failure: { kind: 'invalid', field: '/messages/0/blocks/1', reason: 'orphan-tool-call' },
    })
    expect(
      encode(record, { messages: [message('t1', 'tool', [resultBlock('r1', 'call_a')])] }),
    ).toEqual({
      failure: { kind: 'invalid', field: '/messages/0/blocks/0', reason: 'orphan-tool-result' },
    })
  })

  it('writes tools through the schema hook, with the tool choice', () => {
    const parsed = body(
      encode(testRecord(), { tools: [tool('lookup')], toolChoice: { name: 'lookup' } }),
    )
    expect(parsed.tools).toEqual([
      {
        type: 'function',
        function: { name: 'lookup', description: 'lookup tool', parameters: { type: 'object' } },
      },
    ])
    expect(parsed.tool_choice).toEqual({ type: 'function', function: { name: 'lookup' } })
  })

  it('returns the refusal of the schema hook with the tool path', () => {
    const refused: JsonValue = {
      kind: 'object',
      entries: [{ key: 'refuse', value: { kind: 'boolean', value: true } }],
    }
    const outcome = encode(testRecord(), { tools: [tool('lookup', refused)] })
    expect(outcome).toMatchObject({ failure: { kind: 'unsupported', field: '/tools/0/schema' } })
  })

  it('converts one tool declaration through the tools adapter in the same form', () => {
    const binding = bind()
    const converted = binding.tools.convertToModelPayload({
      name: 'lookup',
      description: 'lookup tool',
      argumentsSchema: {
        kind: 'object',
        entries: [{ key: 'type', value: { kind: 'string', value: 'object' } }],
      },
    })
    if (!('ok' in converted)) throw new Error('convert failed')
    expect(writeJsonText(converted.ok)).toBe(
      '{"function":{"description":"lookup tool","name":"lookup","parameters":{"type":"object"}},"type":"function"}',
    )
  })
})

describe('encode: tool names', () => {
  const record = testRecord()
  const names = (outcome: ReturnType<typeof encode>): unknown => {
    const written = body(outcome)
    return {
      tools: (written.tools as { function: { name: string } }[]).map(item => item.function.name),
      choice: (written.tool_choice as { function: { name: string } }).function.name,
      calls: (written.messages as { tool_calls?: { function: { name: string } }[] }[]).flatMap(
        item => (item.tool_calls ?? []).map(call => call.function.name),
      ),
    }
  }
  const unparsed = (id: string, callId: string, name: string): unknown => ({
    kind: 'tool_call_unparsed',
    id,
    visibility: { toHuman: true, toModel: true },
    callId,
    name,
    raw: '{',
  })

  it('writes every name of the request with the record rule, a parsed or unparsed call alike', () => {
    const outcome = encode(record, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'go')]),
        message('a1', 'assistant', [
          callBlock('c1', 'call_1', 'Files.read'),
          unparsed('c2', 'call_2', 'Web.fetch/v2'),
        ]),
        message('r1', 'tool', [resultBlock('x1', 'call_1')]),
        message('r2', 'tool', [resultBlock('x2', 'call_2')]),
      ],
      tools: [tool('Files.read'), tool('lookup')],
      toolChoice: { name: 'Files.read' },
    })
    expect(names(outcome)).toEqual({
      tools: ['Files_read', 'lookup'],
      choice: 'Files_read',
      calls: ['Files_read', 'Web_fetch_v2'],
    })
  })

  it('a hidden history call takes no gateway name', () => {
    const hidden = {
      ...(callBlock('c1', 'call_1', 'a.b') as object),
      visibility: { toHuman: true, toModel: false },
    }
    const outcome = encode(record, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'go')]),
        message('a1', 'assistant', [textBlock('t1', 'ok'), hidden]),
      ],
      tools: [tool('a_b')],
    })
    expect(body(outcome).tools).toHaveLength(1)
  })

  it('refuses a collision and a name over the record length as unsupported, before the messages', () => {
    expect(encode(record, { tools: [tool('a_b'), tool('a.b')] })).toEqual({
      failure: { kind: 'unsupported', field: '/tools/1/name', adapter: adapterOf(record) },
    })
    const short = testRecord({
      wire: { ...record.wire, toolNames: { rule: 'underscore/1', maxLength: 4 } },
    })
    expect(encode(short, { tools: [tool('a.bc'), tool('a.bcd')] })).toEqual({
      failure: { kind: 'unsupported', field: '/tools/1/name', adapter: adapterOf(short) },
    })
  })
})

describe('encode: cache placement', () => {
  const cached = (ttl: '5m' | '1h') =>
    testRecord({ wire: { ...testRecord().wire, cache: { kind: 'explicit', ttl } } })
  const control = { type: 'ephemeral', ttl: '1h' }

  it('marks the last non-empty text part of the last message, turning compact text into a part', () => {
    const messages = messagesOf(
      encode(cached('1h'), {
        messages: [
          message('u1', 'user', [textBlock('b1', 'a'), imageBlock('b2'), textBlock('b3', '')]),
        ],
      }),
    )
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'a', cache_control: control },
          {
            type: 'image_url',
            image_url: { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'auto' },
          },
          { type: 'text', text: '' },
        ],
      },
    ])
    expect(messagesOf(encode(cached('1h')))).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hello', cache_control: control }] },
    ])
  })

  it('marks the last image of a last user message of images only', () => {
    const messages = messagesOf(
      encode(cached('5m'), {
        messages: [message('u1', 'user', [imageBlock('b1'), imageBlock('b2')])],
      }),
    )
    const url = { url: 'data:image/png;base64,iVBORw0KGgo=', detail: 'auto' }
    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: url },
          { type: 'image_url', image_url: url, cache_control: { type: 'ephemeral', ttl: '5m' } },
        ],
      },
    ])
  })

  it('refuses as unsupported no-cache-target when images and only empty text end the request', () => {
    const record = cached('1h')
    for (const blocks of [
      [textBlock('b1', ''), imageBlock('b2')],
      [imageBlock('b1'), textBlock('b2', '')],
    ])
      expect(encode(record, { messages: [message('u1', 'user', blocks)] })).toEqual({
        failure: { kind: 'unsupported', field: 'no-cache-target', adapter: adapterOf(record) },
      })
  })

  it('refuses as unsupported no-cache-target when the last message has no place', () => {
    const record = cached('1h')
    const outcome = encode(record, {
      messages: [
        message('a1', 'assistant', [callBlock('c1', 'call_a')]),
        message('t1', 'tool', [resultBlock('r1', 'call_a'), imageBlock('b1')]),
        message('a2', 'assistant', [callBlock('c2', 'call_b')]),
        message('t2', 'tool', [resultBlock('r2', 'call_b')]),
      ],
    })
    expect(outcome).toEqual({
      failure: { kind: 'unsupported', field: 'no-cache-target', adapter: adapterOf(record) },
    })
  })
})

describe('encode: replay', () => {
  function assistant(scope: string, thinking = 'pondering'): unknown {
    return message(
      'a1',
      'assistant',
      [thinkingBlock('k1', thinking), stateBlock('s1', 'sealed-1'), textBlock('b1', 'answer')],
      {
        replay: { scope, format: FORMAT, at: [1] },
      },
    )
  }
  const follow = message('u2', 'user', [textBlock('b2', 'next')])
  function omission(id: unknown, scope: string, reason = 'scope'): unknown {
    return { kind: 'replay-omitted', message: id, scope, format: FORMAT, omittedParts: 1, reason }
  }

  it('writes the carried parts of a continuable message through the reasoning hook', () => {
    const probe = engineProbe()
    const encoded = encode(testRecord(), { messages: [assistant(SCOPE), follow] }, probe)
    const messages = messagesOf(encoded)
    expect('ok' in encoded && encoded.ok.carried.length > 0).toBe(true)
    expect(probe.replays).toEqual([
      {
        parts: [{ payload: { kind: 'string', value: 'sealed-1' }, format: FORMAT, paired: [] }],
        thinking: ['pondering'],
        source: 'continuable',
      },
    ])
    expect(messages).toEqual([
      {
        role: 'assistant',
        content: 'answer',
        reasoning_details: [{ type: 'reasoning.encrypted', data: 'sealed-1', format: FORMAT }],
      },
      { role: 'user', content: 'next' },
    ])
  })

  it('carries no reasoning state for a continuable reply of thinking alone', () => {
    const thinkingOnly = message(
      'a1',
      'assistant',
      [thinkingBlock('k1', 'pondering'), textBlock('b1', 'answer')],
      { replay: { scope: SCOPE, format: FORMAT, at: [] } },
    )
    const encoded = encode(testRecord(), { messages: [thinkingOnly, follow] }, engineProbe())
    expect('ok' in encoded && encoded.ok.carried.length > 0).toBe(false)
  })

  it('leaves out the parts and the thinking of a message from another scope', () => {
    const probe = engineProbe()
    const encoded = encode(testRecord(), { messages: [assistant('gateway/other'), follow] }, probe)
    const messages = messagesOf(encoded)
    expect('ok' in encoded && encoded.ok.carried.length > 0).toBe(false)
    expect(probe.replays).toEqual([])
    expect(messages).toEqual([
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'next' },
    ])
  })

  it('writes foreign thinking as text when the declaration of the request says text, and meters it as text', () => {
    const record = testRecord()
    const probe = engineProbe()
    const declaration: ReplayDeclaration = { ...declarationOf(record), foreignThinking: 'text' }
    const messages = messagesOf(
      encode(record, { messages: [assistant('gateway/other'), follow], declaration }, probe),
    )
    expect(
      probe.views[0]?.turns[0]?.blocks.map(block => [
        block.kind,
        'text' in block ? block.text : null,
      ]),
    ).toEqual([
      ['text', 'pondering'],
      ['text', 'answer'],
    ])
    expect(messages).toEqual([
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'pondering' },
          { type: 'text', text: 'answer' },
        ],
      },
      { role: 'user', content: 'next' },
    ])
  })

  it('leaves out every part when the judged request turns replay off, and says nothing: the request chose it (T1 rule 1)', () => {
    const request = fixedRequest(testRecord(), {
      messages: [assistant(SCOPE), follow],
      replay: 'off',
    })
    const outcome = bind(testRecord()).encode(inputOf(request))
    expect(messagesOf(outcome)).toEqual([
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'next' },
    ])
    expect('ok' in outcome && outcome.ok.diagnostics).toEqual([])
  })

  it('projects with the declaration of the request, not the official declaration of the record', () => {
    const record = testRecord()
    const declaration: ReplayDeclaration = {
      ...declarationOf(record),
      accepts: [SCOPE, 'gateway/other'],
    }
    const outcome = encode(record, { messages: [assistant('gateway/other'), follow], declaration })
    expect(messagesOf(outcome)).toEqual([
      {
        role: 'assistant',
        content: 'answer',
        reasoning_details: [{ type: 'reasoning.encrypted', data: 'sealed-1', format: FORMAT }],
      },
      { role: 'user', content: 'next' },
    ])
    expect('ok' in outcome && outcome.ok.diagnostics).toEqual([])
  })

  it('reports each message whose parts stay out for another scope, and nothing for a continuable one', () => {
    const request = fixedRequest(testRecord(), {
      messages: [assistant('gateway/other'), follow],
    })
    const outcome = bind(testRecord()).encode(inputOf(request))
    expect('ok' in outcome && outcome.ok.diagnostics).toEqual([
      omission(request.messages[0]?.id, 'gateway/other'),
    ])
  })

  it('leaves out the parts of a unaccepted message and reports the omission', () => {
    const probe = engineProbe()
    const request = fixedRequest(testRecord(), { messages: [assistant(SCOPE), follow] })
    const unaccepted = request.messages.slice(0, 1).map(item => item.id)
    const outcome = bind(testRecord(), probe).encode(inputOf(request, unaccepted))
    expect(probe.replays).toEqual([])
    expect(messagesOf(outcome)).toEqual([
      { role: 'assistant', content: 'answer' },
      { role: 'user', content: 'next' },
    ])
    expect('ok' in outcome && outcome.ok.diagnostics).toEqual([
      omission(unaccepted[0], SCOPE, 'unaccepted'),
    ])
  })

  it('gives foreign thinking to the reasoning hook when the declaration says adapter', () => {
    const record = testRecord()
    const probe = engineProbe()
    const declaration: ReplayDeclaration = { ...declarationOf(record), foreignThinking: 'adapter' }
    const request = fixedRequest(record, {
      messages: [assistant('gateway/other'), follow],
      declaration,
    })
    expect(messagesOf(bind(record, probe).encode(inputOf(request)))).toEqual([
      { role: 'assistant', content: 'answer', reasoning: 'pondering' },
      { role: 'user', content: 'next' },
    ])
    expect(probe.replays).toEqual([{ parts: [], thinking: ['pondering'], source: 'foreign' }])
  })

  it('refuses foreign thinking for adapter as unsupported when the family has no reasoning codec', () => {
    const record = testRecord()
    const probe = engineProbe()
    const declaration: ReplayDeclaration = { ...declarationOf(record), foreignThinking: 'adapter' }
    const request = fixedRequest(record, {
      messages: [assistant('gateway/other'), follow],
      declaration,
    })
    expect(bind(record, probe, testHooks(probe, false)).encode(inputOf(request))).toEqual({
      failure: { kind: 'unsupported', field: '/messages/0', adapter: adapterOf(record) },
    })
  })

  it('refuses a continuable message with reasoning when the family has no reasoning codec', () => {
    const record = testRecord()
    const probe = engineProbe()
    const outcome = bind(record, probe, testHooks(probe, false)).encode(
      inputOf(fixedRequest(record, { messages: [assistant(SCOPE), follow] })),
    )
    expect(outcome).toEqual({
      failure: { kind: 'unsupported', field: '/messages/0', adapter: adapterOf(record) },
    })
  })
})

describe('bindChatCompletions', () => {
  it('derives the adoption and the replay format from the record and the counting basis from the meter', () => {
    const record = testRecord()
    const probe = engineProbe()
    const meter = testMeter(record, probe)
    const binding = bindChatCompletions({
      record,
      supplier: supplierOf(record),
      hooks: testHooks(probe),
      meter,
      limits: LIMITS,
      release: async () => undefined,
    })
    expect(binding.adoption).toEqual(supplierOf(record).adoption)
    expect(binding.counting).toBe(meter.instance.basis)
    expect(binding.meter).toBe(meter.instance)
    expect(binding.replayFormat).toBe(FORMAT)
  })

  it('wraps the family release once: every call returns the first promise', async () => {
    const probe = engineProbe()
    const binding = bind(testRecord(), probe)
    const first = binding.release()
    expect(binding.release()).toBe(first)
    await first
    expect(probe.released).toBe(1)
  })

  it('refuses a supplier whose adoption is not the adoption of the record', () => {
    const record = testRecord()
    const probe = engineProbe()
    const drifted = testRecord({ revision: '2' })
    expect(() =>
      bindChatCompletions({
        record,
        supplier: supplierOf(drifted),
        hooks: testHooks(probe),
        meter: testMeter(record, probe),
        limits: LIMITS,
        release: async () => undefined,
      }),
    ).toThrow(RangeError)
  })

  it.each([
    [
      'a default out of its own range',
      () => {
        const base = testRecord()
        return testRecord({
          parameters: {
            ...base.parameters,
            temperature: {
              support: 'supported',
              default: { kind: 'send', value: 3 },
              accept: { min: 0, max: 1 },
              wire: { field: 'temperature' },
            },
          },
        })
      },
    ],
    [
      'a fixed field written twice',
      () =>
        testRecord({
          wire: {
            ...testRecord().wire,
            fixed: [
              { field: 'store', value: false },
              { field: 'store', value: false },
            ],
          },
        }),
    ],
    [
      'a fixed value that turns reasoning off',
      () => {
        const base = testRecord()
        const off = { field: 'reasoning.enabled', value: false } as unknown as GatewayParam
        return testRecord({ wire: { ...base.wire, fixed: [off] } })
      },
    ],
    [
      'an extension on a parameter field',
      () => testRecord({ extensions: [{ definition: EXTENSION, field: 'temperature' }] }),
    ],
    [
      'a tool name rule the engine does not have',
      () => {
        const base = testRecord()
        const rule = 'dot/1' as unknown as 'underscore/1'
        return testRecord({ wire: { ...base.wire, toolNames: { rule, maxLength: 64 } } })
      },
    ],
    [
      'a tool name length that is not a positive integer',
      () => {
        const base = testRecord()
        return testRecord({
          wire: { ...base.wire, toolNames: { rule: 'underscore/1', maxLength: 0 } },
        })
      },
    ],
  ])('refuses a record with %s', (_name, make) => {
    const record = make()
    expect(() => bind(record)).toThrow(RangeError)
  })

  it('gives a binding that the family table accepts for its own supplier', async () => {
    const record = testRecord()
    const probe = engineProbe()
    const families = composeFamilies([
      defineFamily({
        owner: OWNER,
        records: [record],
        acquire: async (found, supplier) => ({
          ok: bindChatCompletions({
            record: found,
            supplier,
            hooks: testHooks(probe),
            meter: testMeter(found, probe),
            limits: LIMITS,
            release: async () => undefined,
          }),
        }),
      }),
    ])
    const acquired = await families.acquire(supplierOf(record), new AbortController().signal)
    expect('ok' in acquired && acquired.ok.adoption).toEqual(supplierOf(record).adoption)
  })
})

describe('encode: a file by reference, and words kept apart (chat-completions)', () => {
  const plain = testRecord()
  const taking = testRecord({ wire: { ...testRecord().wire, file: PDF_WIRE } })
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
      type: 'file',
      file: { filename: 'd1.pdf', file_data: `data:application/pdf;base64,${DATA}` },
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

  it('an inline file, or one nothing was read for, is unsupported; a type with no known extension is named by its block', () => {
    const field = '/messages/0/blocks/0'
    const inline = {
      kind: 'file',
      id: 'f1',
      visibility: { toHuman: true, toModel: true },
      storage: 'tests',
      key: 'f',
      mediaType: 'application/pdf',
    }
    expect(
      sent(taking, { messages: [message('u1', 'user', [inline])] }, [documentRead()]),
    ).toMatchObject({
      failure: { kind: 'unsupported', field },
    })
    expect(
      sent(taking, { messages: [message('u1', 'user', [documentBlock('d1')])] }, []),
    ).toMatchObject({
      failure: { kind: 'unsupported', field },
    })
    const zip = { ...DOCUMENT, mediaType: 'application/zip' }
    const zipping = testRecord({
      wire: { ...testRecord().wire, file: { mediaTypes: ['application/zip'], maxBytes: 1024 } },
    })
    const messages = [message('u1', 'user', [textBlock('t1', 'unpack'), documentBlock('z1', zip)])]
    const body = parsed(sent(zipping, { messages }, [documentRead(zip)]))
    expect(partsOf(body)).toContainEqual({
      type: 'file',
      file: { filename: 'z1', file_data: `data:application/zip;base64,${DATA}` },
    })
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

function blocksOf(request: LlmModelRequest): readonly ContentBlock[] {
  return request.messages.flatMap(each => each.blocks as readonly ContentBlock[])
}

describe('encode: an image left out for the size of the request', () => {
  it('is written as the line saying so, without reading a medium for it', () => {
    const record = testRecord()
    const request = fixedRequest(record, {
      messages: [message('u1', 'user', [textBlock('b1', 'a'), pictureBlock('b2')])],
    })
    const outcome = bind(record).encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set(blocksOf(request)),
    })
    expect(messagesOf(outcome)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'a' },
          { type: 'text', text: MEDIA_OMITTED_TEXT },
        ],
      },
    ])
  })

  it('writes the line at the place left out and the bytes at the place kept, for one picture at two places', () => {
    const record = testRecord()
    const blocks = [pictureBlock('b1'), textBlock('t1', 'later'), pictureBlock('b2')]
    const request = fixedRequest(record, { messages: [message('u1', 'user', blocks)] })
    const declaration = request.declarations[0]
    const [older] = blocksOf(request)
    if (older === undefined) throw new Error('the test request has no block')
    const outcome = bind(record).encode({
      request,
      media: [pictureRead(PICTURE)],
      declaration,
      unaccepted: [],
      omitted: new Set([older]),
    })
    const data = Buffer.from(PICTURE_BYTES).toString('base64')
    expect(messagesOf(outcome)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: MEDIA_OMITTED_TEXT },
          { type: 'text', text: 'later' },
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${data}`, detail: 'auto' },
          },
        ],
      },
    ])
  })

  it('leaves the images not left out as the bytes read for them', () => {
    const record = testRecord()
    const other = { ...PICTURE, key: 'picture-2' }
    const request = fixedRequest(record, {
      messages: [message('u1', 'user', [pictureBlock('b1'), pictureBlock('b2', other)])],
    })
    const read = pictureRead(other)
    const outcome = bind(record).encode({
      request,
      media: [read],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set(blocksOf(request).slice(0, 1)),
    })
    const data = Buffer.from(PICTURE_BYTES).toString('base64')
    expect(messagesOf(outcome)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: MEDIA_OMITTED_TEXT },
          {
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${data}`, detail: 'auto' },
          },
        ],
      },
    ])
  })
})

describe('encode: a sound or a file left out for the size of the request (#2483)', () => {
  it('is written as the line in the tool message that gave it back', () => {
    const record = testRecord()
    const request = fixedRequest(record, {
      messages: [
        message('u1', 'user', [textBlock('b1', 'listen')]),
        message('a1', 'assistant', [callBlock('c1', 'call_take')]),
        message('t1', 'tool', [resultBlock('r1', 'call_take'), speechBlock('v1')]),
      ],
    })
    const sound = blocksOf(request).find(block => block.kind === 'voice')
    if (sound === undefined) throw new Error('the test request has no sound')
    const outcome = bind(record).encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set([sound]),
    })
    expect((messagesOf(outcome) as { role: string; content: unknown }[]).at(-1)).toMatchObject({
      role: 'tool',
      content: SOUND_OMITTED_TEXT,
    })
  })

  it('is written as the line naming its kind, without reading a medium for it, whatever the record takes', () => {
    const record = testRecord()
    const request = fixedRequest(record, {
      messages: [message('u1', 'user', [speechBlock('v1'), documentBlock('d1')])],
    })
    const outcome = bind(record).encode({
      request,
      media: [],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set(blocksOf(request)),
    })
    expect(messagesOf(outcome)).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: SOUND_OMITTED_TEXT },
          { type: 'text', text: FILE_OMITTED_TEXT },
        ],
      },
    ])
  })
})
