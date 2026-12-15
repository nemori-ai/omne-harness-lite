import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import { bindMessages, type MessagesRecord } from '../src/messages/index.ts'
import {
  LIMITS,
  engineProbe,
  fixedRequest,
  message,
  supplierOf,
  testMeter,
  textBlock,
  type RequestParts,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'

const PARTS: RequestParts = {
  system: [textBlock('s1', 'be brief')],
  messages: [
    message('m1', 'user', [textBlock('u1', 'asked')]),
    message('m2', 'assistant', [textBlock('a1', 'said')]),
    message('m3', 'user', [textBlock('u2', 'asked again')]),
  ],
}
const marking = (overrides: Partial<MessagesRecord['wire']> = {}): MessagesRecord =>
  messagesRecord({
    wire: {
      cache: { kind: 'explicit', ttl: '1h' },
      image: { mediaTypes: ['image/png'] },
      thinking: { display: 'summarized' },
      toolNames: { rule: 'underscore/1', maxLength: 64 },
      ...overrides,
    },
  })

const capped = (record: MessagesRecord): RequestParts => ({
  ...PARTS,
  parameterAdoptions: [
    {
      supplier: supplierOf(record).adoption,
      applied: { kind: 'max-output-tokens', value: '1000' },
      origin: { kind: 'default', source: supplierOf(record).adoption },
    },
  ],
})

function encode(record: MessagesRecord, keepAlive?: true, parts: RequestParts = PARTS) {
  const request: LlmModelRequest = fixedRequest(record, parts)
  const probe = engineProbe()
  return bindMessages({
    record,
    supplier: supplierOf(record),
    meter: testMeter(record, probe),
    limits: LIMITS,
    release: async () => {},
  }).encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
    ...(keepAlive === undefined ? {} : { keepAlive }),
  })
}

const body = (outcome: ReturnType<typeof encode>): Record<string, unknown> => {
  if (!('ok' in outcome)) throw new Error(`encode failed: ${JSON.stringify(outcome.failure)}`)
  return JSON.parse(writeJsonText(outcome.ok.body)) as Record<string, unknown>
}
const marks = (value: Record<string, unknown>): number =>
  JSON.stringify(value).split('"cache_control"').length - 1

describe('a request sent only to read the entry of its chain again', () => {
  it('asks for the least output the upstream takes, and the full cap without it', () => {
    const record = marking({ keepAliveOutputTokens: '1' })
    expect(body(encode(record, true))['max_tokens']).toBe(1)
    expect(body(encode(record))['max_tokens']).toBe(
      Number(
        record.parameters['max-output-tokens'].support === 'supported'
          ? record.parameters['max-output-tokens'].accept.max
          : '0',
      ),
    )
  })

  it('takes the least output even where the call asked for a cap of its own', () => {
    const record = marking({ keepAliveOutputTokens: '1' })
    expect(body(encode(record, undefined, capped(record)))['max_tokens']).toBe(1000)
    expect(body(encode(record, true, capped(record)))['max_tokens']).toBe(1)
  })

  it('writes no entry of its own: it marks only what the request already begins with', () => {
    const record = marking({ keepAliveOutputTokens: '1' })
    expect(marks(body(encode(record, true)))).toBe(0)
    expect(marks(body(encode(record)))).toBeGreaterThan(0)
  })

  it('is refused where the least output of the upstream was never measured', () => {
    const outcome = encode(marking(), true)
    expect('failure' in outcome && outcome.failure).toMatchObject({
      kind: 'unsupported',
      field: 'keep_alive',
    })
  })
})
