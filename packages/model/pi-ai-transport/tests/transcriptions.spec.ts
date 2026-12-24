import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { PROTOCOLS } from '../src/config.ts'
import { recordAdoption, recordProvider, type PiModelRecordHead } from '../src/family-table.ts'
import { bindGeneration } from '../src/images/binding.ts'
import type { GenerationRecordData } from '../src/images/record.ts'
import { readOwnJson } from '../src/own-json.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'lab/hears'
const RECORD: PiModelRecordHead & GenerationRecordData = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'text',
    maxProducts: '1',
    parameters: [
      {
        name: 'audios',
        required: true,
        value: {
          kind: 'media',
          modality: 'voice',
          max: '1',
          maxBytes: '1024',
          mediaTypes: ['audio/wav', 'audio/mpeg'],
        },
      },
      { name: 'language', required: false, value: { kind: 'text', maxLength: '16' } },
    ],
    wire: {
      audios: {
        field: 'input_audio',
        media: {
          entry: 'sound',
          single: true,
          formats: { 'audio/wav': 'wav', 'audio/mpeg': 'mp3' },
        },
      },
      language: { field: 'language' },
    },
  },
}
const ACCOUNTING = {
  place: 'openrouter',
  costUnit: 'openrouter-credit',
  generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
}
const SOUND = { storage: 's', key: 'k', mediaType: 'audio/mpeg', bytes: '4', digest: 'd' }
const SUPPLIER: Supplier = {
  adoption: recordAdoption('test-hears', RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}

function sendFor(parameters: GenerationModelRequest['parameters']) {
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [SUPPLIER],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters,
    sendBy: '2026-12-23T06:00:00.000Z',
    deadlineMs: '900000',
    source: REQUEST.source,
  }
  const binding = bindGeneration('test-hears', RECORD, SUPPLIER, 'transcriptions')
  const paired = sendOf(binding, request, 0, {
    maxDecisionBytes: undefined,
    maxProductBytes: 1_048_576,
    json: LIMITS.json,
  })
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}

function frame(value: unknown) {
  const read = readOwnJson(JSON.stringify(value), LIMITS.json)
  if (read.kind !== 'ok') throw new Error(read.kind)
  return { kind: 'data', value: read.value as JsonValue } as never
}

function factsOf(answer: unknown): readonly SentFact[] {
  const decoder = sendFor([{ name: 'audios', value: [SOUND] }]).createDecoder(ACCOUNTING)
  const read = decoder.accept(frame(answer))
  if (!('ok' in read)) throw new Error(JSON.stringify(read))
  const end = decoder.end()
  if (!('ok' in end)) throw new Error(JSON.stringify(end))
  return [...(read.ok as SentFact[]), ...(end.ok as SentFact[])]
}

describe('the transcriptions interface', () => {
  it('is a generation answered in one whole body', () => {
    expect(PROTOCOLS.transcriptions).toEqual({ kind: 'generation', framing: 'whole' })
  })

  it('writes the bytes of the sound in base64 beside the name its format has upstream', () => {
    const send = sendFor([
      { name: 'audios', value: [SOUND] },
      { name: 'language', value: 'ja' },
    ])
    const read = { reference: SOUND, mime: 'audio/mpeg', bytes: new Uint8Array([1, 2, 3, 4]) }
    const encoded = send.encode([read as never], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: MODEL,
      input_audio: { data: 'AQIDBA==', format: 'mp3' },
      language: 'ja',
    })
  })

  it('gives the words as one text product, what was heard by the second, and the cost the answer names', () => {
    const usage = { seconds: 9.2, input_tokens: 83, output_tokens: 30, cost: 0.000508 }
    const facts = factsOf({ text: 'Hello there.', usage })
    expect(facts.map(fact => fact.kind)).toEqual([
      'block-open',
      'block-delta',
      'block-seal',
      'account',
      'ended',
    ])
    expect(facts[2]).toMatchObject({ block: { kind: 'text', text: 'Hello there.' } })
    expect(facts[3]).toMatchObject({
      value: {
        usage: [
          { name: 'sound', lexeme: '9.2', unit: 'second' },
          { name: 'input', lexeme: '83', unit: 'token' },
          { name: 'output', lexeme: '30', unit: 'token' },
        ],
        cost: [{ state: 'known', lexeme: '0.000508', source: 'billable' }],
      },
    })
    expect(facts[4]).toMatchObject({ termination: { kind: 'completed' } })
  })

  it('keeps a sound without speech as empty words, and a cost the answer leaves out as unknown', () => {
    const facts = factsOf({ text: '' })
    expect(facts.map(fact => fact.kind)).toEqual(['block-open', 'block-seal', 'account', 'ended'])
    expect(facts[2]).toMatchObject({ value: { usage: [], cost: [{ state: 'unknown' }] } })
  })

  it('refuses an answer without words and one that never came', () => {
    const fresh = () => sendFor([{ name: 'audios', value: [SOUND] }]).createDecoder(ACCOUNTING)
    expect(fresh().accept(frame({ words: [] }))).toMatchObject({
      failure: { cause: 'upstream-protocol', diagnostic: 'transcript-without-text' },
    })
    expect(fresh().end()).toMatchObject({ failure: { diagnostic: 'transcript-no-answer' } })
  })

  it('binds a record that makes words on this interface only', () => {
    expect(() => bindGeneration('test-hears', RECORD, SUPPLIER, 'speech')).toThrow('cannot make')
    const voice = { ...RECORD, generation: { ...RECORD.generation, output: 'voice' as const } }
    expect(() => bindGeneration('test-hears', voice, SUPPLIER, 'transcriptions')).toThrow(
      'cannot make',
    )
  })
})
