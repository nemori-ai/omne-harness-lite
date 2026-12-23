import type { ContentReference } from '@omne-harness/content-block'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import {
  videoReadHeader,
  videoReadingArguments,
  videoReadingOf,
  type LlmModelRequest,
  type MediaReaderBinding,
  type ModelFault,
  type VideoReading,
} from '@omne-harness/model-contract'
import { judgeModelMessage, type TransportFact } from '@omne-harness/model-contract/provider'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { PiChatBinding, PiProtocolFrame } from '../src/index.ts'
import { gatherMedia } from '../src/media.ts'
import { bindResponses, type ItemEntry, type ResponsesRecord } from '../src/responses/index.ts'
import { readItems, sealItems } from '../src/responses/reasoning.ts'
import {
  LIMITS,
  SCOPE,
  SPEECH_BYTES,
  callBlock,
  engineProbe,
  fixedRequest,
  message,
  pictureBlock,
  pictureRead,
  resultBlock,
  speechBlock,
  speechRead,
  stateBlock,
  supplierOf,
  testMeter,
  textBlock,
  tool,
  TEST_BUDGET,
} from './support/chat-record.ts'
import { ITEMS_FORMAT, reasoningItem, responsesRecord, stream } from './support/responses-record.ts'

const SHOWN = { toHuman: true, toModel: true }
const VIDEO = {
  storage: 'tests',
  key: 'clip-1',
  mediaType: 'video/mp4',
  bytes: '1000',
  digest: 'f'.repeat(64),
}
const FRAME = {
  ...VIDEO,
  key: 'frame-1',
  mediaType: 'image/jpeg',
  bytes: '4',
  digest: 'a'.repeat(64),
}
const SOUND = {
  ...VIDEO,
  key: 'sound-1',
  mediaType: 'audio/wav',
  bytes: '4',
  digest: 'b'.repeat(64),
}
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

const videoBlock = (id: string, ref: ContentReference = VIDEO): unknown => ({
  kind: 'file',
  id,
  visibility: SHOWN,
  ref,
  transcript: null,
  facts: { kind: 'file' },
})
const frameBlock = (id: string) => pictureBlock(id, FRAME)
const soundBlock = (id: string) => speechBlock(id, SOUND)
const frameRead = () => pictureRead(FRAME, 'image/jpeg', JPEG)
const soundRead = () => speechRead(SOUND)

const READER: MediaReaderBinding = { tool: 'Files', command: 'open' }
const READ: Extract<VideoReading, { kind: 'read' }> = {
  kind: 'read',
  ref: VIDEO,
  fragment: {
    startSeconds: 1,
    endSeconds: 3,
    modalities: ['frames', 'audio'],
    frames: { fps: 2, size: { width: 320, height: 240 }, crop: null },
  },
}
const METADATA: VideoReading = { kind: 'describe', ref: VIDEO }
const READ_HEADER = videoReadHeader({
  kind: 'read',
  frames: [{ timestampSeconds: 1, block: frameBlock('f1') as never }],
  audio: { startSeconds: 1, block: soundBlock('a1') as never },
})
const METADATA_HEADER = videoReadHeader({
  kind: 'metadata',
  metadata: { durationSeconds: 6, width: 640, height: 360, sourceFps: 30, hasAudio: true },
})
const WORDS = 'the video could not be read'

const WATCHING = responsesRecord({
  wire: {
    ...responsesRecord().wire,
    image: { mediaTypes: ['image/png', 'image/jpeg'] },
    voice: { mediaTypes: ['audio/wav'] },
    video: { read: 'client' },
  },
})
const BLIND = responsesRecord({
  wire: {
    ...responsesRecord().wire,
    image: { mediaTypes: ['image/png', 'image/jpeg'] },
    voice: { mediaTypes: ['audio/wav'] },
  },
})
const TOOLS = [tool('Files'), tool('lookup')]

function bind(record: ResponsesRecord = WATCHING, reader: MediaReaderBinding | null = READER) {
  return bindResponses({
    record,
    supplier: supplierOf(record),
    meter: testMeter(record, engineProbe()),
    limits: LIMITS,
    ...(reader === null ? {} : { reader }),
    release: async () => {},
  })
}

const call = (id: string, callId: string, made: VideoReading) => ({
  kind: 'tool_call',
  id,
  visibility: SHOWN,
  callId,
  name: 'Files',
  arguments: videoReadingArguments(READER, made),
})
const asked = message('u1', 'user', [videoBlock('v1'), textBlock('t1', 'what happens?')])
const answered = (made: VideoReading, ...body: unknown[]) => [
  asked,
  message('a1', 'assistant', [call('c1', 'call-1', made)]),
  message('r1', 'tool', [resultBlock('x1', 'call-1'), ...body]),
]

function encodeWith(
  messages: readonly unknown[],
  options: Readonly<{
    record?: ResponsesRecord
    reader?: MediaReaderBinding | null
    tools?: typeof TOOLS
    media?: Parameters<PiChatBinding['encode']>[0]['media']
  }> = {},
) {
  const record = options.record ?? WATCHING
  const tools = options.tools ?? TOOLS
  const request: LlmModelRequest = fixedRequest(record, { messages, tools })
  return bind(record, options.reader === undefined ? READER : options.reader).encode({
    request,
    media: options.media ?? [frameRead(), soundRead()],
    declaration: request.declarations[0],
    unaccepted: [],
  })
}

function input(outcome: ReturnType<typeof encodeWith>): readonly Record<string, unknown>[] {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  const body = JSON.parse(writeJsonText(outcome.ok.body)) as { input: Record<string, unknown>[] }
  return body.input
}

function bodyOf(outcome: ReturnType<typeof encodeWith>): Record<string, unknown> {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  return JSON.parse(writeJsonText(outcome.ok.body)) as Record<string, unknown>
}

const dataOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const VIDEO_ID = /^v[0-9a-f]{32}$/

/** The first part of the first item of a request, as the interface reads it. */
function firstPart(outcome: ReturnType<typeof encodeWith>): Record<string, unknown> {
  const content: unknown = input(outcome)[0]?.['content']
  if (!Array.isArray(content)) throw new Error('the first item has no content')
  const [part]: unknown[] = content
  if (typeof part !== 'object' || part === null) throw new Error('the first item has no part')
  return { ...part }
}

describe('encode: a video by reference', () => {
  it('is written as a reference the model reads through the client, by an id derived from the reference', () => {
    const reference = firstPart(encodeWith([asked]))
    expect(reference).toEqual({
      type: 'input_video_reference',
      execution: 'client',
      video_id: expect.stringMatching(VIDEO_ID),
    })
    expect(firstPart(encodeWith([asked]))['video_id']).toBe(reference['video_id'])
    const other = message('u1', 'user', [videoBlock('v1', { ...VIDEO, key: 'clip-2' })])
    expect(firstPart(encodeWith([other]))['video_id']).not.toBe(reference['video_id'])
  })

  it('declares the native video reader beside the reading tool, which stays a function like the others', () => {
    expect(bodyOf(encodeWith([asked])).tools).toEqual([
      expect.objectContaining({ type: 'function', name: 'Files' }),
      expect.objectContaining({ type: 'function', name: 'lookup' }),
      { type: 'video_read', execution: 'client' },
    ])
  })

  it('declares no native video reader when the request does not declare the reading tool', () => {
    expect(
      bodyOf(
        encodeWith([message('u1', 'user', [textBlock('t1', 'hi')])], { tools: [tool('lookup')] }),
      ).tools,
    ).toEqual([expect.objectContaining({ type: 'function', name: 'lookup' })])
  })

  it('is a handle in words where the record has no native video item, and the reader a plain function', () => {
    const blind = BLIND
    const outcome = encodeWith([asked], { record: blind })
    expect(firstPart(outcome)).toEqual({
      type: 'input_text',
      text: expect.stringMatching(
        /^A video is here\. Watch it with Files open and the content reference/u,
      ),
    })
    expect(
      bodyOf(encodeWith([message('u1', 'user', [textBlock('t1', 'hi')])], { record: blind })).tools,
    ).toEqual([
      expect.objectContaining({ type: 'function', name: 'Files' }),
      expect.objectContaining({ type: 'function', name: 'lookup' }),
    ])
  })

  it('goes as a native item also from the result of a tool that opened it', () => {
    const opened = [
      message('u1', 'user', [textBlock('t1', 'open it')]),
      message('a1', 'assistant', [callBlock('c1', 'call-open')]),
      message('r1', 'tool', [
        resultBlock('r1', 'call-open'),
        textBlock('d1', 'done'),
        videoBlock('v2'),
      ]),
    ]
    const items = input(encodeWith(opened))
    const output = items.findIndex(item => item['type'] === 'function_call_output')
    const after = items.slice(output + 1)
    expect(JSON.stringify(after)).toContain('"type":"input_video_reference"')
  })

  it('is unsupported where the binding names no reader, or the request declares none', () => {
    for (const outcome of [
      encodeWith([asked], { reader: null }),
      encodeWith([asked], { record: BLIND, reader: null }),
      encodeWith([asked], { tools: [tool('lookup')] }),
    ])
      expect(outcome).toMatchObject({
        failure: { kind: 'unsupported', field: '/messages/0/blocks/0' },
      })
  })

  it('is never read: gathering media skips it and the frames and sound a tool gave back, read where they fit', async () => {
    const request = fixedRequest(WATCHING, {
      messages: answered(READ, textBlock('h', READ_HEADER), frameBlock('f1'), soundBlock('a1')),
      tools: TOOLS,
    })
    const reads: ContentReference[] = []
    const gathered = await gatherMedia({
      request,
      binding: bind(),
      read: async reference => {
        reads.push(reference)
        return { failure: { kind: 'unavailable', diagnostic: 'test' } }
      },
      signal: new AbortController().signal,
    })
    expect(reads).toEqual([])
    expect(gathered).toEqual({ ok: [] })
    const blindReads: ContentReference[] = []
    expect(
      await gatherMedia({
        request: fixedRequest(BLIND, { messages: [asked] }),
        binding: bind(BLIND),
        read: async reference => {
          blindReads.push(reference)
          return { failure: { kind: 'unavailable', diagnostic: 'test' } }
        },
        signal: new AbortController().signal,
      }),
    ).toEqual({ ok: [] })
    expect(blindReads).toEqual([])
  })
})

describe('encode: a call of the reader and its result', () => {
  it('a read goes as a native read call with an id made from the call, its result as frames and sound', () => {
    const outcome = encodeWith(
      answered(READ, textBlock('h', READ_HEADER), frameBlock('f1'), soundBlock('a1')),
    )
    const videoId = firstPart(outcome)['video_id']
    expect(input(outcome).slice(1)).toEqual([
      {
        type: 'video_read_call',
        id: 'vrc_call1',
        call_id: 'call-1',
        execution: 'client',
        status: 'completed',
        video_id: videoId,
        start_seconds: 1,
        end_seconds: 3,
        modalities: ['frames', 'audio'],
        frames: { fps: 2, size: { width: 320, height: 240 } },
      },
      {
        type: 'video_read_call_output',
        execution: 'client',
        call_id: 'call-1',
        status: 'completed',
        output: {
          frames: [{ timestamp_seconds: 1, image_url: `data:image/jpeg;base64,${dataOf(JPEG)}` }],
          audio: { start_seconds: 1, audio_url: `data:audio/wav;base64,${dataOf(SPEECH_BYTES)}` },
        },
      },
    ])
  })

  it('a metadata call goes as a native metadata call, its result as the metadata', () => {
    const items = input(encodeWith(answered(METADATA, textBlock('h', METADATA_HEADER))))
    expect(items.slice(1)).toEqual([
      {
        type: 'video_metadata_call',
        id: 'vmc_call1',
        call_id: 'call-1',
        execution: 'client',
        video_id: expect.stringMatching(VIDEO_ID),
      },
      {
        type: 'video_metadata_call_output',
        execution: 'client',
        call_id: 'call-1',
        output: { duration_seconds: 6, width: 640, height: 360, source_fps: 30, has_audio: true },
      },
    ])
  })

  it('a read that could not be read answers in words', () => {
    const items = input(encodeWith(answered(READ, textBlock('h', WORDS))))
    expect(items.at(-1)).toEqual({
      type: 'video_read_call_output',
      execution: 'client',
      call_id: 'call-1',
      status: 'completed',
      output: WORDS,
    })
  })

  it('the words of a read are cut to the 2000 characters the interface takes', () => {
    const long = '读'.repeat(2500)
    const output = input(encodeWith(answered(READ, textBlock('h', long)))).at(-1)?.['output']
    expect(typeof output === 'string' ? Array.from(output).length : null).toBe(2000)
    expect(typeof output === 'string' && output.endsWith('读…')).toBe(true)
  })

  it('a read keeps its frames and sound when the request put a reference line after each of them', () => {
    const line = (id: string) => textBlock(id, 'Content reference of the image above: {}')
    const items = input(
      encodeWith(
        answered(
          READ,
          textBlock('h', READ_HEADER),
          frameBlock('f1'),
          line('n1'),
          soundBlock('a1'),
          line('n2'),
        ),
      ),
    )
    expect(items.at(-1)).toMatchObject({
      type: 'video_read_call_output',
      output: { frames: [{ timestamp_seconds: 1 }], audio: { start_seconds: 1 } },
    })
  })

  it('a metadata call that could not be read goes as a plain call and its words, which the interface takes', () => {
    const items = input(encodeWith(answered(METADATA, textBlock('h', WORDS))))
    expect(items.slice(1)).toEqual([
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'Files',
        arguments: writeJsonText(videoReadingArguments(READER, METADATA)),
      },
      { type: 'function_call_output', call_id: 'call-1', output: WORDS },
    ])
  })

  it('a read the reader refuses, a rate past thirty, goes as a plain call and its words', () => {
    const fragment = { ...READ.fragment, frames: { fps: 40, size: null, crop: null } }
    const refused = videoReadingArguments(READER, { ...READ, fragment })
    const messages = [
      asked,
      message('a1', 'assistant', [{ ...call('c1', 'call-1', READ), arguments: refused }]),
      message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', WORDS)]),
    ]
    expect(input(encodeWith(messages)).slice(1)).toEqual([
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'Files',
        arguments: writeJsonText(refused),
      },
      { type: 'function_call_output', call_id: 'call-1', output: WORDS },
    ])
  })

  it('a call of the reader whose arguments are not a read, and any call of another tool, go as plain calls', () => {
    const messages = [
      asked,
      message('a1', 'assistant', [
        callBlock('c1', 'call-1', 'Files'),
        callBlock('c2', 'call-2', 'lookup'),
      ]),
      message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h1', 'bad arguments')]),
      message('r2', 'tool', [resultBlock('x2', 'call-2'), textBlock('h2', 'found')]),
    ]
    expect(
      input(encodeWith(messages))
        .slice(1)
        .map(item => item['type']),
    ).toEqual(['function_call', 'function_call', 'function_call_output', 'function_call_output'])
  })

  it('frames do not go in the user message that carries the images of other results', () => {
    const types = input(
      encodeWith(answered(READ, textBlock('h', READ_HEADER), frameBlock('f1'), soundBlock('a1'))),
    ).map(item => item['type'] ?? item['role'])
    expect(types).toEqual(['message', 'video_read_call', 'video_read_call_output'])
  })

  it('a frame left out for the size of the request is left out of the read', () => {
    const request: LlmModelRequest = fixedRequest(WATCHING, {
      messages: answered(READ, textBlock('h', READ_HEADER), frameBlock('f1'), soundBlock('a1')),
      tools: TOOLS,
    })
    const frame = request.messages[2]?.blocks[2]
    if (frame === undefined) throw new Error('no frame')
    const outcome = bind().encode({
      request,
      media: [soundRead()],
      declaration: request.declarations[0],
      unaccepted: [],
      omitted: new Set([frame as never]),
    })
    expect(input(outcome).at(-1)).toMatchObject({ output: { frames: [] } })
  })
})

describe('encode: a reply that carries its video call back', () => {
  const REASONING = {
    kind: 'object',
    entries: [
      { key: 'encrypted_content', value: { kind: 'string', value: 'sealed' } },
      { key: 'id', value: { kind: 'string', value: 'rs_1' } },
      { key: 'summary', value: { kind: 'array', items: [] } },
      { key: 'type', value: { kind: 'string', value: 'reasoning' } },
    ],
  } as const
  const UPSTREAM_ITEM = {
    kind: 'object',
    entries: [
      { key: 'call_id', value: { kind: 'string', value: 'call-1' } },
      { key: 'compression', value: { kind: 'number', lexeme: '0.05' } },
      { key: 'id', value: { kind: 'string', value: 'vrc_upstream' } },
      { key: 'type', value: { kind: 'string', value: 'video_read_call' } },
    ],
  } as const
  const entries: readonly ItemEntry[] = [
    { type: 'reasoning', item: REASONING },
    { type: 'video_read_call', id: 'vrc_upstream', callId: 'call-1', item: UPSTREAM_ITEM },
  ]

  it('puts the item back as the upstream wrote it, after its reasoning', () => {
    const messages = [
      asked,
      message(
        'a1',
        'assistant',
        [call('c1', 'call-1', READ), stateBlock('s1', sealItems(entries, []))],
        {
          replay: { scope: SCOPE, format: ITEMS_FORMAT, at: [1] },
        },
      ),
      message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', WORDS)]),
    ]
    expect(input(encodeWith(messages)).slice(1, 3)).toEqual([
      { encrypted_content: 'sealed', id: 'rs_1', summary: [], type: 'reasoning' },
      { call_id: 'call-1', compression: 0.05, id: 'vrc_upstream', type: 'video_read_call' },
    ])
  })

  it('keeps a video entry through sealing and reading the reasoning state', () => {
    expect(readItems(sealItems(entries, []), [])).toEqual(entries)
  })

  const carried = (made: VideoReading | null, answer: readonly unknown[]) =>
    input(
      encodeWith([
        asked,
        message(
          'a1',
          'assistant',
          [
            made === null ? callBlock('c1', 'call-1', 'Files') : call('c1', 'call-1', made),
            stateBlock('s1', sealItems(entries, [])),
          ],
          { replay: { scope: SCOPE, format: ITEMS_FORMAT, at: [1] } },
        ),
        message('r1', 'tool', [resultBlock('x1', 'call-1'), ...answer]),
      ]),
    )[2]

  it('writes the call as this request needs it when it now goes another way than the upstream item', () => {
    expect(carried(METADATA, [textBlock('h', METADATA_HEADER)])).toMatchObject({
      type: 'video_metadata_call',
      id: 'vmc_call1',
    })
    expect(carried(null, [textBlock('h', WORDS)])).toMatchObject({ type: 'function_call' })
  })
})

describe('encode: whether a call of the reader goes natively', () => {
  const judged = (each: unknown) => {
    const done = judgeModelMessage(each)
    if (!('ok' in done)) throw new Error(`the fixture is no model message: ${JSON.stringify(done)}`)
    return done.ok
  }
  const described = judged(message('a1', 'assistant', [call('c1', 'call-1', METADATA)]))
  const plainly = [judged(message('u1', 'user', [textBlock('t1', 'how long is it?')]))]
  const second = (messages: readonly unknown[], reader?: MediaReaderBinding | null) =>
    input(encodeWith(messages, reader === undefined ? {} : { reader }))[1]

  it('follows the answer of the same reply, each time it is sent', () => {
    expect(
      second([
        ...plainly,
        described,
        judged(message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', WORDS)])),
      ]),
    ).toMatchObject({ type: 'function_call' })
    expect(
      second([
        ...plainly,
        described,
        judged(
          message('r2', 'tool', [resultBlock('x2', 'call-1'), textBlock('h', METADATA_HEADER)]),
        ),
      ]),
    ).toMatchObject({ type: 'video_metadata_call' })
  })

  it('follows the reader of the binding, for the same messages', () => {
    const messages = [
      ...plainly,
      described,
      judged(message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', METADATA_HEADER)])),
    ]
    expect(second(messages, null)).toMatchObject({ type: 'function_call' })
    expect(second(messages)).toMatchObject({ type: 'video_metadata_call' })
  })

  it('goes plainly for another tool whose arguments read like a reading', () => {
    const messages = [
      ...plainly,
      message('a1', 'assistant', [{ ...call('c1', 'call-1', METADATA), name: 'lookup' }]),
      message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', METADATA_HEADER)]),
    ]
    expect(second(messages)).toMatchObject({ type: 'function_call', name: 'lookup' })
  })

  it('refuses a description not yet answered as a call without its result', () => {
    expect(encodeWith([...plainly, described])).toMatchObject({
      failure: { kind: 'invalid', reason: 'orphan-tool-call' },
    })
  })

  it('lets a tool choice name the reading tool, which stays a function', () => {
    const forced = responsesRecord({
      ...WATCHING,
      accepts: { forcedToolChoice: true, endsWithAssistant: false },
    })
    const choose = (name: string) => {
      const request = fixedRequest(forced, {
        messages: plainly,
        tools: TOOLS,
        toolChoice: { name },
      })
      return bind(forced).encode({
        request,
        media: [],
        declaration: request.declarations[0],
        unaccepted: [],
      })
    }
    expect(bodyOf(choose('Files')).tool_choice).toEqual({ type: 'function', name: 'Files' })
  })
})

const ACCOUNTING = { place: 'provider', costUnit: 'usd' }

type Run = Readonly<{ facts: readonly TransportFact[]; fault: ModelFault | null }>

function decode(frames: readonly PiProtocolFrame[], messages: readonly unknown[] = [asked]): Run {
  const request = fixedRequest(WATCHING, { messages, tools: TOOLS })
  const decoder = bind().createDecoder({ request, accounting: ACCOUNTING, budget: TEST_BUDGET })
  const facts: TransportFact[] = []
  for (const item of [...frames, stream.completed()]) {
    const accepted = decoder.accept(item)
    if (!('ok' in accepted)) return { facts, fault: accepted.failure }
    facts.push(...accepted.ok)
  }
  const ended = decoder.end()
  if (!('ok' in ended)) return { facts, fault: ended.failure }
  return { facts: [...facts, ...ended.ok], fault: null }
}

const sealedOf = (run: Run) =>
  run.facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block] : []))

function videoIdSent(): string {
  const id = firstPart(encodeWith([asked]))['video_id']
  if (typeof id !== 'string') throw new Error('no video id')
  return id
}

const readItem = (videoId: string, extra: object = {}) => ({
  type: 'video_read_call',
  id: 'vrc_up',
  call_id: 'call_9',
  status: 'completed',
  execution: 'client',
  video_id: videoId,
  compression: 0.05,
  frames: { fps: 3.0 },
  start_seconds: 0.0,
  end_seconds: 2.0,
  modalities: ['frames'],
  ...extra,
})

describe('decode: a call of the native reader', () => {
  it('becomes a call of the reader tool, its arguments the read of the video the id was made from', () => {
    const run = decode([
      stream.created,
      stream.added(0, {
        type: 'video_read_call',
        id: 'vrc_up',
        call_id: 'call_9',
        status: 'in_progress',
      }),
      stream.done(0, readItem(videoIdSent())),
    ])
    expect(run.fault).toBeNull()
    expect(sealedOf(run)).toEqual([
      expect.objectContaining({
        kind: 'tool_call',
        callId: 'call_9',
        name: 'Files',
        arguments: videoReadingArguments(READER, {
          kind: 'read',
          ref: VIDEO,
          fragment: {
            startSeconds: 0,
            endSeconds: 2,
            modalities: ['frames'],
            frames: { fps: 3, size: null, crop: null },
          },
        }),
      }),
    ])
    expect(run.facts.at(-1)).toMatchObject({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
  })

  it('a metadata call becomes a metadata call of the reader tool', () => {
    const run = decode([
      stream.created,
      stream.added(0, { type: 'video_metadata_call', id: 'vmc_up', call_id: 'call_8' }),
      stream.done(0, {
        type: 'video_metadata_call',
        id: 'vmc_up',
        call_id: 'call_8',
        execution: 'client',
        video_id: videoIdSent(),
        start_seconds: 1,
      }),
    ])
    expect(sealedOf(run)).toEqual([
      expect.objectContaining({
        name: 'Files',
        arguments: videoReadingArguments(READER, METADATA),
      }),
    ])
  })

  it('an id the request did not send is passed on as it came, for the tool to refuse', () => {
    const run = decode([
      stream.created,
      stream.added(0, { type: 'video_read_call', id: 'vrc_up', call_id: 'call_9' }),
      stream.done(0, readItem('unknown')),
    ])
    const [made] = sealedOf(run)
    if (made?.kind !== 'tool_call') throw new Error('no call')
    expect(JSON.parse(writeJsonText(made.arguments))).toEqual({
      command: 'open',
      params: {
        video_id: 'unknown',
        start_seconds: 0,
        end_seconds: 2,
        modalities: ['frames'],
        frames: { fps: 3 },
      },
    })
  })

  it('passes the interval on as the model wrote it, for the reader to judge', () => {
    const run = decode([
      stream.created,
      stream.added(0, { type: 'video_read_call', id: 'vrc_up', call_id: 'call_9' }),
      stream.done(0, readItem(videoIdSent(), { frames: { fps: 99, quality: 1 } })),
    ])
    const [made] = sealedOf(run)
    if (made?.kind !== 'tool_call') throw new Error('no call')
    expect(JSON.parse(writeJsonText(made.arguments))).toMatchObject({
      params: { frames: { fps: 99, quality: 1 } },
    })
  })

  it('keeps the item in the reasoning state after its reasoning', () => {
    const run = decode([
      stream.created,
      ...reasoningItem(0, 'rs_1'),
      stream.added(1, { type: 'video_read_call', id: 'vrc_up', call_id: 'call_9' }),
      stream.done(1, readItem(videoIdSent())),
    ])
    const state = sealedOf(run).find(block => block.kind === 'reasoning_state')
    if (state?.kind !== 'reasoning_state') throw new Error('no reasoning state')
    expect(readItems(state.payload, [])?.map(entry => entry.type)).toEqual([
      'reasoning',
      'video_read_call',
    ])
  })

  it.each([
    ['no reader is bound', null, TOOLS],
    ['the request offers no tool, so nothing was given to read with', READER, []],
  ])('is refused as out of place when %s', (_name, reader, tools) => {
    const words = message('u1', 'user', [textBlock('t1', 'what happens?')])
    const request = fixedRequest(WATCHING, { messages: [words], tools })
    const decoder = bind(WATCHING, reader).createDecoder({
      request,
      accounting: ACCOUNTING,
      budget: TEST_BUDGET,
    })
    decoder.accept(stream.created)
    expect(
      decoder.accept(stream.added(0, { type: 'video_read_call', id: 'vrc_up', call_id: 'call_9' })),
    ).toMatchObject({ failure: { cause: 'upstream-protocol' } })
  })
})

describe('a read call, decoded and then sent back, asks for the same read', () => {
  const seconds = fc.integer({ min: 0, max: 7_200_000 }).map(ms => ms / 1000)
  const lengths = fc.integer({ min: 1, max: 600_000 }).map(ms => ms / 1000)
  const reads = fc.record({
    start: seconds,
    length: lengths,
    modalities: fc.constantFrom(
      ['frames'] as const,
      ['audio'] as const,
      ['frames', 'audio'] as const,
    ),
    fps: fc.integer({ min: 1, max: 300 }).map(tenths => tenths / 10),
    size: fc.option(
      fc.record({
        width: fc.integer({ min: 1, max: 4096 }),
        height: fc.integer({ min: 1, max: 4096 }),
      }),
      { nil: undefined },
    ),
  })
  type Read = Readonly<{
    start: number
    length: number
    modalities: readonly ('frames' | 'audio')[]
    fps: number
    size: Readonly<{ width: number; height: number }> | undefined
  }>
  const itemOf = (videoId: string, read: Read, extra: object = {}) =>
    readItem(videoId, {
      start_seconds: read.start,
      end_seconds: read.start + read.length,
      modalities: read.modalities,
      frames: read.modalities.includes('frames')
        ? { fps: read.fps, ...(read.size === undefined ? {} : { size: read.size }) }
        : undefined,
      ...extra,
    })
  const roundTrip = (item: object) => {
    const run = decode([
      stream.created,
      stream.added(0, { type: 'video_read_call', id: 'vrc_up', call_id: 'call_9' }),
      stream.done(0, item),
    ])
    const [made] = sealedOf(run)
    return input(
      encodeWith([
        asked,
        message('a1', 'assistant', [made]),
        message('r1', 'tool', [resultBlock('x1', 'call_9'), textBlock('h', WORDS)]),
      ]),
    )[1]
  }

  it('holds for any interval, modalities, rate and size the reader takes', () => {
    const videoId = videoIdSent()
    fc.assert(
      fc.property(reads, read => {
        const item = JSON.parse(JSON.stringify(itemOf(videoId, read))) as Record<string, unknown>
        const { id: _id, compression: _compression, ...derived } = item
        expect(roundTrip(item)).toEqual({ ...derived, id: 'vrc_call9' })
      }),
      { numRuns: 50 },
    )
  })

  it('goes back as a plain call when the reader would refuse what the model asked', () => {
    const videoId = videoIdSent()
    fc.assert(
      fc.property(reads, fc.boolean(), (read, backwards) => {
        const refused = backwards
          ? { start_seconds: read.start + read.length, end_seconds: read.start }
          : { modalities: ['frames'], frames: { fps: 30 + read.fps } }
        expect(roundTrip(itemOf(videoId, read, refused))).toMatchObject({ type: 'function_call' })
      }),
      { numRuns: 50 },
    )
  })
})

describe('a read made through the plain function and sent to the native reader', () => {
  const seconds = fc.integer({ min: 0, max: 7_200_000 }).map(ms => ms / 1000)
  const pixels = fc.integer({ min: 1, max: 4096 })
  const asking = fc.record(
    {
      start_seconds: seconds,
      end_seconds: seconds,
      modalities: fc.subarray(['frames', 'audio'] as const),
      frames: fc.record(
        {
          fps: fc.integer({ min: 1, max: 600 }).map(tenths => tenths / 10),
          size: fc.record({ width: pixels, height: pixels }),
          crop: fc.record({ x: fc.nat(4096), y: fc.nat(4096), width: pixels, height: pixels }),
        },
        { requiredKeys: ['fps'] },
      ),
    },
    { requiredKeys: ['start_seconds', 'end_seconds'] },
  )

  it('is a native read exactly when the reader would take it, and decodes back to the same reading', () => {
    fc.assert(
      fc.property(asking, params => {
        const read = readJsonText(
          JSON.stringify({ command: 'open', params: { ref: VIDEO, ...params } }),
          {
            maxBytes: 65_536,
            maxDepth: 16,
            maxItems: 256,
            maxMembers: 64,
            maxStringLength: 4096,
            maxNumberLength: 32,
          },
        )
        if (read.kind !== 'ok') throw new Error('json')
        const reading = videoReadingOf(READER, read.value)
        const made = {
          kind: 'tool_call',
          id: 'c1',
          visibility: SHOWN,
          callId: 'call-1',
          name: 'Files',
          arguments: read.value,
        }
        const [sent] = input(
          encodeWith([
            asked,
            message('a1', 'assistant', [made]),
            message('r1', 'tool', [resultBlock('x1', 'call-1'), textBlock('h', WORDS)]),
          ]),
        ).slice(1, 2)
        if (sent === undefined) throw new Error('no call was sent')
        if (reading === null) {
          expect(sent).toMatchObject({
            type: 'function_call',
            arguments: writeJsonText(read.value),
          })
          return
        }
        expect(sent['type']).toBe('video_read_call')
        const run = decode([
          stream.created,
          stream.added(0, { type: 'video_read_call', id: sent['id'], call_id: sent['call_id'] }),
          stream.done(0, sent),
        ])
        const [back] = sealedOf(run)
        if (back?.kind !== 'tool_call') throw new Error('no call')
        expect(videoReadingOf(READER, back.arguments)).toEqual(reading)
      }),
      { numRuns: 200 },
    )
  })
})
