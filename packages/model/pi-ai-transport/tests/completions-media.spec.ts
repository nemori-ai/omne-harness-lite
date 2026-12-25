import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeJsonText } from '@omne-harness/json-text'
import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { PROTOCOLS } from '../src/config.ts'
import { decodeBody, type Progress } from '../src/fact-stream.ts'
import { recordAdoption, recordProvider, type PiModelRecordHead } from '../src/family-table.ts'
import { bindGeneration } from '../src/images/binding.ts'
import type { GenerationRecordData } from '../src/images/record.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import type { SendEnd } from '../src/termination.ts'
import { readAll } from './support/read-all.ts'
import { FRAMES, LIMITS, REQUEST } from './support/test-family.ts'

// The stream of probe L2 (2026-12-16) cut to size: the encrypted reasoning keeps 64 characters and the
// audio the first 4096 bytes of the song, which are lyria-4.head.mp3; every other byte is as it came.
const FIXTURES = join(import.meta.dirname, 'fixtures', 'completions-media')
const STREAM = readFileSync(join(FIXTURES, 'lyria-4.sse'))
const SONG = new Uint8Array(readFileSync(join(FIXTURES, 'lyria-4.head.mp3')))
const MODEL = 'google/lyria-4'
const RECORD: PiModelRecordHead & GenerationRecordData = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'voice',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
      { name: 'lyrics', required: false, value: { kind: 'text', maxLength: '4000' } },
      { name: 'seed', required: false, value: { kind: 'integer', min: '0', max: '9' } },
    ],
    wire: {
      prompt: { field: 'content' },
      lyrics: { field: 'content', lead: 'Lyrics:' },
      seed: { field: 'seed' },
    },
    fixed: { modalities: ['text', 'audio'] },
  },
}
const ACCOUNTING = { place: 'openrouter', costUnit: 'openrouter-credit' }
const MAX_PRODUCT = 16_777_216

function sendFor(parameters: GenerationModelRequest['parameters'], maxProductBytes = MAX_PRODUCT) {
  const supplier: Supplier = {
    adoption: recordAdoption('test-songs', RECORD),
    provider: recordProvider(RECORD),
    model: MODEL,
    credential: { layer: 'official' },
  }
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters,
    sendBy: '2026-12-16T06:00:00.000Z',
    deadlineMs: '900000',
    source: REQUEST.source,
  }
  const binding = bindGeneration('test-songs', RECORD, supplier, 'completions-media')
  const paired = sendOf(binding, request, 0, {
    maxDecisionBytes: undefined,
    maxProductBytes,
    json: LIMITS.json,
  })
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}

function bodyOf(parameters: GenerationModelRequest['parameters']) {
  const encoded = sendFor(parameters).encode([], [])
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
  return JSON.parse(writeJsonText(encoded.ok.body)) as unknown
}

const SAID: GenerationModelRequest['parameters'] = [{ name: 'prompt', value: 'a calm piano piece' }]

/** Reads a stream through the send's own decoder and limits, in chunks of the given size. */
async function read(
  stream: Uint8Array,
  maxProductBytes = MAX_PRODUCT,
  chunk = 65_536,
): Promise<{ facts: unknown[]; end: SendEnd }> {
  const send = sendFor(SAID, maxProductBytes)
  const progress: Progress = { bodyComplete: false }
  const body = (async function* () {
    for (let at = 0; at < stream.byteLength; at += chunk) yield stream.subarray(at, at + chunk)
  })()
  const reading = decodeBody({
    body,
    decoder: send.createDecoder(ACCOUNTING),
    url: new URL('https://openrouter.ai/api/v1/chat/completions'),
    endMarker: '[DONE]',
    framing: send.framing ?? PROTOCOLS['completions-media'].framing,
    limits: send.frameLimits ?? FRAMES,
    letGo: () => undefined,
    progress,
  })
  const facts: unknown[] = []
  for (;;) {
    const step = await reading.next()
    if (step.done) return { facts, end: step.value }
    const fact: SentFact = step.value
    facts.push(fact.kind === 'product' ? { ...fact, bytes: await readAll(fact.bytes) } : fact)
  }
}

const sse = (...events: readonly unknown[]) =>
  new TextEncoder().encode(
    [...events.map(event => `data: ${JSON.stringify(event)}\n\n`), 'data: [DONE]\n\n'].join(''),
  )
const delta = (part: Readonly<Record<string, unknown>>) => ({
  choices: [{ index: 0, delta: { role: 'assistant', content: '', ...part } }],
})
const audio = (bytes: Uint8Array) =>
  delta({ audio: { data: Buffer.from(bytes).toString('base64') } })

describe('the completions-media interface', () => {
  it('is a generation interface read as an event stream', () => {
    expect(PROTOCOLS['completions-media']).toEqual({ kind: 'generation', framing: 'events' })
  })

  it('asks in one user message: each part the record puts there, in its declared order, under its lead', () => {
    expect(
      bodyOf([
        { name: 'seed', value: '7' },
        { name: 'lyrics', value: 'Morning light on the river\nWe walk slowly by the shore' },
        { name: 'prompt', value: 'a cheerful folk song' },
      ]),
    ).toEqual({
      model: MODEL,
      modalities: ['text', 'audio'],
      stream: true,
      seed: 7,
      messages: [
        {
          role: 'user',
          content:
            'a cheerful folk song\n\nLyrics:\nMorning light on the river\nWe walk slowly by the shore',
        },
      ],
    })
    expect(bodyOf(SAID)).toEqual({
      model: MODEL,
      modalities: ['text', 'audio'],
      stream: true,
      messages: [{ role: 'user', content: 'a calm piano piece' }],
    })
  })

  it('reads the stream of probe L2 into one song, of no stated type, and the cost of its last part, not its words', async () => {
    const { facts, end } = await read(new Uint8Array(STREAM))
    expect(facts).toEqual([
      { kind: 'product', index: '0', output: 'voice', mediaType: null, bytes: SONG },
      {
        kind: 'account',
        event: 'usage',
        value: {
          usage: [
            { name: 'input', state: 'known', lexeme: '17', unit: 'token' },
            { name: 'output', state: 'known', lexeme: '332', unit: 'token' },
          ],
          cost: [{ state: 'known', lexeme: '0.1', unit: 'openrouter-credit', source: 'billable' }],
          trimmed: { state: 'unknown', unit: 'token' },
          place: 'openrouter',
          duration: { state: 'unknown' },
          revision: '1',
        },
      },
    ])
    expect(end).toEqual({ kind: 'decoded', termination: { kind: 'completed', reason: 'stop' } })
  })

  it('joins the audio of several parts, in the order they came, into the one song', async () => {
    const { facts } = await read(
      sse(audio(SONG.subarray(0, 1000)), audio(SONG.subarray(1000))),
      MAX_PRODUCT,
      97,
    )
    expect(facts[0]).toEqual({
      kind: 'product',
      index: '0',
      output: 'voice',
      mediaType: null,
      bytes: SONG,
    })
  })

  it('keeps the cost of a part that has it when parts without usage or choices follow', async () => {
    const { facts } = await read(
      sse(
        audio(SONG),
        { choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, cost: 0.1 } },
        { choices: [] },
        delta({}),
      ),
    )
    expect(facts[1]).toMatchObject({
      kind: 'account',
      value: { cost: [{ state: 'known', lexeme: '0.1' }] },
    })
  })

  it('takes a song of exactly the largest product', async () => {
    const { facts } = await read(sse(audio(SONG)), SONG.byteLength)
    expect(facts[0]).toMatchObject({ kind: 'product', bytes: SONG })
  })

  it('ends upstream-protocol on a part that is not an object', async () => {
    const { end } = await read(
      new TextEncoder().encode(`data: 5\n\n${new TextDecoder().decode(sse(audio(SONG)))}`),
    )
    expect(end).toEqual({
      kind: 'decoder-fault',
      fault: {
        cause: 'upstream-protocol',
        diagnostic: 'generation-event-not-an-object',
        upstreamStatus: null,
      },
    })
  })

  it('writes a field named content at the top on any other interface', async () => {
    const supplier: Supplier = {
      adoption: recordAdoption('test-songs', RECORD),
      provider: recordProvider(RECORD),
      model: MODEL,
      credential: { layer: 'official' },
    }
    const binding = bindGeneration('test-songs', RECORD, supplier, 'speech')
    const paired = sendOf(
      binding,
      {
        kind: 'generation',
        profile: REQUEST.profile,
        suppliers: [supplier],
        fallback: false,
        retryPolicy: REQUEST.retryPolicy,
        parameters: SAID,
        sendBy: '2026-12-16T06:00:00.000Z',
        deadlineMs: '900000',
        source: REQUEST.source,
      },
      0,
      { maxDecisionBytes: undefined, maxProductBytes: MAX_PRODUCT, json: LIMITS.json },
    )
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    const encoded = paired.ok.encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: MODEL,
      modalities: ['text', 'audio'],
      content: 'a calm piano piece',
    })
  })

  it('ends upstream-protocol when the stream ends with words and no sound', async () => {
    const { facts, end } = await read(sse(delta({ content: '# Soft Morning' }), delta({})))
    expect(facts.some(fact => (fact as { kind: string }).kind === 'product')).toBe(false)
    expect(end).toEqual({
      kind: 'decoder-fault',
      fault: {
        cause: 'upstream-protocol',
        diagnostic: 'generation-no-product',
        upstreamStatus: null,
      },
    })
  })

  it('ends upstream-unavailable when the stream carries an error', async () => {
    const { end } = await read(sse(audio(SONG), { error: { code: 502, message: 'busy' } }))
    expect(end).toEqual({
      kind: 'decoder-fault',
      fault: {
        cause: 'upstream-unavailable',
        diagnostic: 'generation-error 502: busy',
        upstreamStatus: '502',
      },
    })
  })

  it('ends output-unavailable when the song grows past the largest product', async () => {
    const { end } = await read(sse(audio(SONG), audio(SONG)), SONG.byteLength + 10)
    expect(end).toEqual({
      kind: 'decoder-fault',
      fault: {
        cause: 'output-unavailable',
        diagnostic: 'product-too-large',
        upstreamStatus: null,
        made: true,
      },
    })
  })

  it('reads a part of 10 MiB of sound as one event', async () => {
    const big = new Uint8Array(10 * 1_048_576).fill(0x55)
    const { facts } = await read(sse(audio(big)), 20_971_520)
    const product = facts[0] as { kind: string; bytes: Uint8Array }
    expect(product.kind).toBe('product')
    expect(product.bytes.byteLength).toBe(big.byteLength)
  })
})
