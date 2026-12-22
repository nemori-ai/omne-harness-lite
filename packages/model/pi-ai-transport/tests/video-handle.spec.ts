import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest, MediaReaderBinding } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { PiChatBinding } from '../src/index.ts'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import {
  LIMITS,
  callBlock,
  engineProbe,
  type EngineProbe,
  fixedRequest,
  message,
  resultBlock,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
  tool,
  type RequestParts,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'

const SHOWN = { toHuman: true, toModel: true }
const VIDEO = {
  storage: 'tests',
  key: 'clip-1',
  mediaType: 'video/mp4',
  bytes: '1000',
  digest: 'f'.repeat(64),
}
const clip = (id: string) => ({
  kind: 'file',
  id,
  visibility: SHOWN,
  ref: VIDEO,
  transcript: null,
})
const HANDLE =
  /^A video is here\. Watch it with Files open and the content reference written after this: without start_seconds/u
const asked = [message('u1', 'user', [textBlock('t1', 'who wins?'), clip('v1')])]
const opened = [
  message('u1', 'user', [textBlock('t1', 'open it')]),
  message('a1', 'assistant', [callBlock('c1', 'call-1', 'Files')]),
  message('r1', 'tool', [resultBlock('r1', 'call-1'), textBlock('d1', 'done'), clip('v2')]),
]
const READER: MediaReaderBinding = { tool: 'Files', command: 'open' }
const WITH_READER: RequestParts = { tools: [tool('Shell'), tool('Files')] }
const WITHOUT_READER: RequestParts = { tools: [tool('Shell')] }

type Engine = Readonly<{
  name: string
  bind(reader: MediaReaderBinding | undefined, probe?: EngineProbe): PiChatBinding
  record: Parameters<typeof fixedRequest>[0]
}>

const ENGINES: readonly Engine[] = [
  {
    name: 'Chat Completions',
    record: testRecord(),
    bind(reader, probe = engineProbe()) {
      const record = testRecord()
      return bindChatCompletions({
        record,
        supplier: supplierOf(record),
        hooks: testHooks(probe),
        meter: testMeter(record, probe),
        limits: LIMITS,
        ...(reader === undefined ? {} : { reader }),
        release: async () => {},
      })
    },
  },
  {
    name: 'Messages',
    record: messagesRecord(),
    bind(reader, probe = engineProbe()) {
      const record = messagesRecord()
      return bindMessages({
        record,
        supplier: supplierOf(record),
        meter: testMeter(record, probe),
        limits: LIMITS,
        ...(reader === undefined ? {} : { reader }),
        release: async () => {},
      })
    },
  },
]

function encode(
  engine: Engine,
  messages: readonly unknown[],
  parts: RequestParts,
  reader?: MediaReaderBinding,
) {
  const request: LlmModelRequest = fixedRequest(engine.record, { ...parts, messages })
  return engine.bind(reader).encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
}

function texts(outcome: ReturnType<typeof encode>): readonly string[] {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  const found: string[] = []
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (typeof value === 'object' && value !== null)
      for (const [key, item] of Object.entries(value)) {
        if (key === 'text' && typeof item === 'string') found.push(item)
        else walk(item)
      }
  }
  walk(JSON.parse(writeJsonText(outcome.ok.body)))
  return found
}

describe.each(ENGINES)('the $name interface writes a video as words on how to watch it', engine => {
  it('where the request declares the reading tool, in a message of the person', () => {
    expect(texts(encode(engine, asked, WITH_READER, READER)).some(each => HANDLE.test(each))).toBe(
      true,
    )
  })

  it('and in the result of a tool that opened one', () => {
    expect(texts(encode(engine, opened, WITH_READER, READER)).some(each => HANDLE.test(each))).toBe(
      true,
    )
  })

  it('and gives the meter the words it wrote where the video is, not a file', () => {
    for (const messages of [asked, opened]) {
      const probe = engineProbe()
      const request: LlmModelRequest = fixedRequest(engine.record, { ...WITH_READER, messages })
      const encoded = engine.bind(READER, probe).encode({
        request,
        media: [],
        declaration: request.declarations[0],
        unaccepted: [],
      })
      expect(encoded).toHaveProperty('ok')
      const blocks = probe.views.at(-1)?.turns.flatMap(turn => turn.blocks) ?? []
      expect(blocks.filter(block => block.kind === 'file')).toEqual([])
      expect(blocks.some(block => block.kind === 'text' && HANDLE.test(block.text))).toBe(true)
    }
  })

  it('and as unsupported, naming the block, where no reading tool is named or declared', () => {
    for (const outcome of [
      encode(engine, asked, WITH_READER),
      encode(engine, asked, WITHOUT_READER, READER),
    ])
      expect(outcome).toMatchObject({
        failure: { kind: 'unsupported', field: '/messages/0/blocks/1' },
      })
  })
})
