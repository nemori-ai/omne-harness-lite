import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import type {
  FixedModelRequest,
  GenerationModelRequest,
  Supplier,
} from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { bindGeneration } from '../src/images/binding.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import { isLiveSend, sendOf } from '../src/send.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'
import { readAll } from './support/read-all.ts'

const MODEL = 'openai/gpt-image-2.6-flare'
const OWNER = 'test-generation'
const RECORD = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'image',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
      { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
      { name: 'aspectRatio', required: false, value: { kind: 'choice', values: ['1:1', '16:9'] } },
    ],
    wire: {
      prompt: { field: 'prompt' },
      quality: { field: 'quality' },
      aspectRatio: { field: 'aspect_ratio' },
    },
  },
} as const
const SUPPLIER: Supplier = {
  adoption: recordAdoption(OWNER, RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}
const ACCOUNTING = {
  place: 'openrouter',
  costUnit: 'openrouter-credit',
  generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
}
// A one-pixel PNG, in place of the 1.9 MB image of the recorded event.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
// The completed event of a recorded stream (OJ, 2026-12-02), its bytes swapped for the pixel above.
const COMPLETED = {
  type: 'image_generation.completed',
  b64_json: PNG.toString('base64'),
  media_type: 'image/png',
  created: 1796210027,
  usage: {
    prompt_tokens: 15,
    completion_tokens: 824,
    total_tokens: 839,
    cost: 0.024795,
    is_byok: false,
    completion_tokens_details: { reasoning_tokens: 0, image_tokens: 824 },
  },
}

function requestOf(
  parameters: GenerationModelRequest['parameters'] = [
    { name: 'aspectRatio', value: '1:1' },
    { name: 'prompt', value: 'a blue kettle' },
    { name: 'quality', value: 'low' },
  ],
): GenerationModelRequest {
  return {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [SUPPLIER],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters,
    sendBy: '2026-12-03T04:00:00.000Z',
    deadlineMs: '900000',
    source: REQUEST.source,
  }
}
const binding = () => bindGeneration(OWNER, RECORD, SUPPLIER, 'images')
const pairing = (request: FixedModelRequest = requestOf(), maxProductBytes?: number) =>
  sendOf(binding(), request, 0, { maxDecisionBytes: undefined, maxProductBytes, json: LIMITS.json })
const send = (request?: FixedModelRequest) => {
  const paired = pairing(request, 4_194_304)
  if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
  return paired.ok
}
const frameOf = (body: unknown) => {
  const read = readJsonText(JSON.stringify(body), {
    ...LIMITS.json,
    maxStringLength: 1 << 22,
    maxBytes: 1 << 22,
  })
  if (read.kind !== 'ok') throw new Error('no frame')
  return { kind: 'data', value: read.value } as const
}
const factsOf = (step: { ok: readonly SentFact[] } | { failure: unknown }) => {
  if (!('ok' in step)) throw new Error(JSON.stringify(step))
  return step.ok
}

describe('the body of a generation', () => {
  it('names the model, writes each parameter under its wire field, and asks for a stream', () => {
    const encoded = send().encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: MODEL,
      aspect_ratio: '1:1',
      prompt: 'a blue kettle',
      quality: 'low',
      stream: true,
    })
  })

  it('is not sent for a parameter the record does not write, nor without a bound on a product', () => {
    const encoded = send(requestOf([{ name: 'seed', value: '7' }])).encode([], [])
    expect(encoded).toEqual({
      failure: { kind: 'invalid', field: 'request/parameters', reason: 'not-on-the-wire' },
    })
    expect(pairing(requestOf(), undefined)).toMatchObject({
      failure: { kind: 'unsupported', field: 'limits.generation' },
    })
  })

  const SEED = { name: 'seed', required: false, value: { kind: 'integer', min: '0', max: '9' } }
  const IMAGES = {
    name: 'images',
    required: false,
    value: {
      kind: 'media',
      modality: 'image',
      max: '1',
      maxBytes: '1024',
      mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
    },
  }
  const STRAY = {
    storage: 'media',
    key: 'objects/aa/bike.png',
    mediaType: 'image/png',
    bytes: '8',
    digest: `sha256:${'a'.repeat(64)}`,
  }
  it.each([
    [
      'a parameter it declares but gives no wire field',
      { parameters: [...RECORD.generation.parameters, SEED], wire: RECORD.generation.wire },
      { name: 'seed', value: '7' },
    ],
    [
      'a wire field for a parameter it does not declare',
      {
        parameters: RECORD.generation.parameters,
        wire: { ...RECORD.generation.wire, seed: { field: 'seed' } },
      },
      { name: 'seed', value: '7' },
    ],
    [
      'images on a wire field that takes no media',
      {
        parameters: [...RECORD.generation.parameters, IMAGES],
        wire: { ...RECORD.generation.wire, images: { field: 'input_references' } },
      },
      { name: 'images', value: [STRAY] },
    ],
  ])('is not sent for %s', (_case, generation, parameter) => {
    const record = { ...RECORD, generation: { ...RECORD.generation, ...generation } } as const
    const paired = sendOf(
      bindGeneration(OWNER, record as never, SUPPLIER, 'images'),
      requestOf([parameter as never, { name: 'prompt', value: 'x' }]),
      0,
      { maxDecisionBytes: undefined, maxProductBytes: 4_194_304, json: LIMITS.json },
    )
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    expect(paired.ok.encode([], [])).toEqual({
      failure: { kind: 'invalid', field: 'request/parameters', reason: 'not-on-the-wire' },
    })
  })

  it('takes frames large enough for a product, beyond the limits of a chat event', () => {
    const { frameLimits } = send()
    expect(frameLimits?.maxEventBytes).toBeGreaterThan(4_194_304)
    expect(frameLimits?.json.maxStringLength).toBeGreaterThan(4_194_304)
  })
})

describe('the events of a generation', () => {
  it('make a product of each completed image, then one account and the end of the call', async () => {
    const reading = send().createDecoder(ACCOUNTING)
    const facts = [
      ...factsOf(reading.accept(frameOf({ type: 'image_generation.partial_image' }))),
      ...factsOf(reading.accept(frameOf(COMPLETED))),
      ...factsOf(reading.accept({ kind: 'end-marker' })),
      ...factsOf(reading.end()),
    ]
    expect(facts.map(fact => fact.kind)).toEqual(['product', 'account', 'ended'])
    const [product, account, ended] = facts
    expect(product).toMatchObject({
      kind: 'product',
      index: '0',
      output: 'image',
      mediaType: 'image/png',
    })
    if (product?.kind !== 'product') throw new Error('no product')
    expect(Buffer.from(await readAll(product.bytes)).equals(PNG)).toBe(true)
    expect(account).toEqual({
      kind: 'account',
      event: 'usage',
      value: {
        usage: [
          { name: 'input', state: 'known', lexeme: '15', unit: 'token' },
          { name: 'output', state: 'known', lexeme: '824', unit: 'token' },
        ],
        cost: [
          { state: 'known', lexeme: '0.024795', unit: 'openrouter-credit', source: 'billable' },
        ],
        trimmed: { state: 'unknown', unit: 'token' },
        place: 'openrouter',
        duration: { state: 'unknown' },
        revision: '1',
      },
    })
    expect(ended).toEqual({ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } })
  })

  it('that make no image end the call upstream-protocol', () => {
    const reading = send().createDecoder(ACCOUNTING)
    expect(reading.end()).toEqual({
      failure: {
        cause: 'upstream-protocol',
        diagnostic: 'generation-no-product',
        upstreamStatus: null,
      },
    })
  })

  it('that carry an error fail the call, and a refused request is input rejected', () => {
    const reading = send().createDecoder(ACCOUNTING)
    const message = 'the prompt shows a real person'
    for (const [error, failure] of [
      [
        { code: 'moderation_blocked', message },
        {
          cause: 'input-rejected',
          diagnostic: `generation-error moderation_blocked: ${message}`,
          upstreamStatus: null,
        },
      ],
      [
        { code: 'insufficient_quota' },
        {
          cause: 'unclassified',
          diagnostic: 'generation-error insufficient_quota',
          upstreamStatus: null,
          exhausted: true,
        },
      ],
      [
        { code: 'rate_limit_exceeded', message: 'slow down' },
        {
          cause: 'upstream-unavailable',
          diagnostic: 'generation-error rate_limit_exceeded: slow down',
          upstreamStatus: null,
          throttled: true,
        },
      ],
      [
        { type: 'server_error' },
        {
          cause: 'upstream-unavailable',
          diagnostic: 'generation-error server_error',
          upstreamStatus: null,
        },
      ],
      [
        { code: '400', message: 'bad size' },
        {
          cause: 'input-rejected',
          diagnostic: 'generation-error 400: bad size',
          upstreamStatus: '400',
        },
      ],
    ] as const)
      expect(send().createDecoder(ACCOUNTING).accept(frameOf({ error }))).toEqual({ failure })
    expect(reading.refused?.(400, '{}')).toEqual({
      fault: { cause: 'input-rejected', diagnostic: 'generation-refused', upstreamStatus: '400' },
      at: null,
      reason: 'generation_refused',
    })
    expect(reading.refused?.(503, '{}')).toBeNull()
  })

  it('numbers each product, so the call ends with what it made', () => {
    const reading = send().createDecoder(ACCOUNTING)
    const first = factsOf(reading.accept(frameOf(COMPLETED)))
    const second = factsOf(reading.accept(frameOf(COMPLETED)))
    expect(
      [...first, ...second].map(fact => (fact.kind === 'product' ? fact.index : null)),
    ).toEqual(['0', '1'])
    expect(factsOf(reading.end()).map(fact => fact.kind)).toEqual(['account', 'ended'])
  })

  it('gives unknowns for counts and cost the event does not carry, and keeps a zero it does', () => {
    const { usage: _usage, ...withoutUsage } = COMPLETED
    const reading = send().createDecoder(ACCOUNTING)
    factsOf(reading.accept(frameOf(withoutUsage)))
    expect(factsOf(reading.end())[0]).toMatchObject({
      kind: 'account',
      value: {
        usage: [
          { name: 'input', state: 'unknown', unit: 'token' },
          { name: 'output', state: 'unknown', unit: 'token' },
        ],
        cost: [{ state: 'unknown', unit: 'openrouter-credit', source: 'billable' }],
      },
    })
    const zero = send().createDecoder(ACCOUNTING)
    factsOf(zero.accept(frameOf({ ...COMPLETED, usage: { ...COMPLETED.usage, prompt_tokens: 0 } })))
    const account = factsOf(zero.end())[0]
    expect(account).toMatchObject({ kind: 'account' })
    expect(account?.kind === 'account' ? account.value.usage[0] : null).toEqual({
      name: 'input',
      state: 'known',
      lexeme: '0',
      unit: 'token',
    })
  })

  it('reads a product without a media type, and refuses an event that is not an object', () => {
    const { media_type: _mediaType, ...noType } = COMPLETED
    const reading = send().createDecoder(ACCOUNTING)
    expect(factsOf(reading.accept(frameOf(noType)))[0]).toMatchObject({
      kind: 'product',
      mediaType: null,
    })
    const other = send().createDecoder(ACCOUNTING)
    expect(other.accept(frameOf(5))).toEqual({
      failure: {
        cause: 'upstream-protocol',
        diagnostic: 'generation-event-not-an-object',
        upstreamStatus: null,
      },
    })
  })

  it('names an error that carries no code', () => {
    const reading = send().createDecoder(ACCOUNTING)
    expect(reading.accept(frameOf({ error: {} }))).toEqual({
      failure: {
        cause: 'unclassified',
        diagnostic: 'generation-error',
        upstreamStatus: null,
      },
    })
  })

  it('a completed image without bytes is a protocol fault', () => {
    const reading = send().createDecoder(ACCOUNTING)
    expect(reading.accept(frameOf({ ...COMPLETED, b64_json: '' }))).toEqual({
      failure: {
        cause: 'upstream-protocol',
        diagnostic: 'generation-image-without-bytes',
        upstreamStatus: null,
      },
    })
  })
})

describe('a record whose model answers whole', () => {
  const WHOLE_RECORD = {
    ...RECORD,
    generation: { ...RECORD.generation, framing: 'whole' },
  } as const
  const wholeSend = () => {
    const paired = sendOf(bindGeneration(OWNER, WHOLE_RECORD, SUPPLIER, 'images'), requestOf(), 0, {
      maxDecisionBytes: undefined,
      maxProductBytes: 4_194_304,
      json: LIMITS.json,
    })
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    return paired.ok
  }
  const fault = (diagnostic: string) => ({
    failure: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null },
  })

  it('is sent without a stream and framed whole, while a streaming record keeps its events', () => {
    const encoded = wholeSend().encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).not.toHaveProperty('stream')
    expect(wholeSend().framing).toBe('whole')
    expect(send().framing).toBeUndefined()
  })

  it('makes a product of each image of the answer, and refuses an image without bytes', () => {
    const image = { b64_json: PNG.toString('base64'), media_type: 'image/png' }
    const reading = wholeSend().createDecoder(ACCOUNTING)
    const facts = factsOf(reading.accept(frameOf({ data: [image], usage: COMPLETED.usage })))
    expect(facts).toMatchObject([{ kind: 'product', index: '0', mediaType: 'image/png' }])
    expect(factsOf(reading.end()).map(fact => fact.kind)).toEqual(['account', 'ended'])
    const bare = wholeSend().createDecoder(ACCOUNTING)
    expect(bare.accept(frameOf({ data: [{ media_type: 'image/png' }] }))).toEqual(
      fault('generation-image-without-bytes'),
    )
  })

  it('ends upstream-protocol when the answer holds no image, or is a streamed event', () => {
    const empty = wholeSend().createDecoder(ACCOUNTING)
    expect(factsOf(empty.accept(frameOf({ data: [] })))).toEqual([])
    expect(empty.end()).toEqual(fault('generation-no-product'))
    const streamed = wholeSend().createDecoder(ACCOUNTING)
    expect(factsOf(streamed.accept(frameOf(COMPLETED)))).toEqual([])
    expect(streamed.end()).toEqual(fault('generation-no-product'))
  })
})

describe('a record whose answer is one product', () => {
  const SPEECH = {
    name: 'google/gemini-3.8-flash-tts',
    revision: '1',
    route: { provider: 'openrouter', model: 'google/gemini-3.8-flash-tts' },
    status: 'current',
    generation: {
      output: 'voice',
      maxProducts: '1',
      parameters: [
        { name: 'text', required: true, value: { kind: 'text', maxLength: '4096' } },
        { name: 'voice', required: false, value: { kind: 'choice', values: ['Kore'] } },
      ],
      wire: { text: { field: 'input' }, voice: { field: 'voice' } },
    },
  } as const
  const MUSIC = {
    ...SPEECH,
    name: 'fal-ai/minimax-music/v2.6',
    route: { provider: 'fal', model: 'fal-ai/minimax-music/v2.6' },
    generation: {
      ...SPEECH.generation,
      parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
      wire: { prompt: { field: 'prompt' } },
      fixed: { is_instrumental: true },
    },
  } as const
  const supplierOf = (record: typeof SPEECH | typeof MUSIC): Supplier => ({
    adoption: recordAdoption(OWNER, record),
    provider: recordProvider(record),
    model: record.name,
    credential: { layer: 'official' },
  })
  const speechSend = () =>
    sendOf(
      bindGeneration(OWNER, SPEECH, supplierOf(SPEECH), 'speech'),
      requestOf([
        { name: 'text', value: 'read this' },
        { name: 'voice', value: 'Kore' },
      ]),
      0,
      {
        maxDecisionBytes: undefined,
        maxProductBytes: 1_048_576,
        json: LIMITS.json,
      },
    )
  const musicSend = () =>
    sendOf(
      bindGeneration(OWNER, MUSIC, supplierOf(MUSIC), 'speech'),
      requestOf([{ name: 'prompt', value: 'a slow waltz' }]),
      0,
      {
        maxDecisionBytes: undefined,
        maxProductBytes: 8_388_608,
        json: LIMITS.json,
      },
    )

  it('writes the text under its wire field without asking for a stream', () => {
    const paired = speechSend()
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    const encoded = paired.ok.encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: 'google/gemini-3.8-flash-tts',
      input: 'read this',
      voice: 'Kore',
    })
  })

  it('writes the fields the record fixes as they are', () => {
    const paired = musicSend()
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    const encoded = paired.ok.encode([], [])
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    expect(JSON.parse(writeJsonText(encoded.ok.body))).toEqual({
      model: 'fal-ai/minimax-music/v2.6',
      is_instrumental: true,
      prompt: 'a slow waltz',
    })
  })

  it('takes the body as the product, then one account and the end, and refuses a second body', async () => {
    const paired = speechSend()
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    const reading = paired.ok.createDecoder(ACCOUNTING)
    expect(reading.accept(frameOf({ type: 'anything' }))).toEqual({
      failure: {
        cause: 'upstream-protocol',
        diagnostic: 'media-answer-not-bytes',
        upstreamStatus: null,
      },
    })
    const files = {
      path: () => '/tmp/does-not-matter',
      read: () => new Uint8Array([1, 2, 3]),
      discard: async () => {},
    } as unknown as Parameters<NonNullable<typeof reading.acceptProduct>>[0]['files']
    const facts = factsOf(
      reading.acceptProduct?.({ into: '/tmp/x', mediaType: 'audio/wav', files }) ?? {
        failure: null as never,
      },
    )
    expect(facts[0]).toMatchObject({ kind: 'product', output: 'voice', mediaType: 'audio/wav' })
    expect(
      reading.acceptProduct?.({ into: '/tmp/x', mediaType: 'audio/wav', files }),
    ).toMatchObject({
      failure: { diagnostic: 'media-second-product' },
    })
    expect(factsOf(reading.end()).map(fact => fact.kind)).toEqual(['account', 'ended'])
  })
})

describe('a generation that gives images', () => {
  const IMAGE_RULE = {
    kind: 'media',
    modality: 'image',
    max: '16',
    maxBytes: '10485760',
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
  } as const
  const FRAME_RULE = {
    kind: 'media',
    modality: 'image',
    max: '1',
    maxBytes: '10485760',
    mediaTypes: ['image/png', 'image/jpeg', 'image/webp'],
  } as const
  const EDITS = {
    ...RECORD,
    generation: {
      ...RECORD.generation,
      parameters: [
        ...RECORD.generation.parameters,
        { name: 'images', required: false, value: IMAGE_RULE },
      ],
      wire: {
        ...RECORD.generation.wire,
        images: {
          field: 'input_references',
          media: { entry: 'image_url' },
          framing: 'whole',
        },
      },
    },
  } as const
  const VIDEO = {
    ...RECORD,
    generation: {
      output: 'video',
      maxProducts: '1',
      parameters: [
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } },
        { name: 'firstFrame', required: false, value: FRAME_RULE },
        { name: 'lastFrame', required: false, value: FRAME_RULE },
      ],
      wire: {
        prompt: { field: 'prompt' },
        firstFrame: {
          field: 'frame_images',
          media: { entry: 'image_url', frame: 'first_frame' },
        },
        lastFrame: {
          field: 'frame_images',
          media: { entry: 'image_url', frame: 'last_frame' },
        },
      },
    },
  } as const
  const reference = (key: string, mediaType = 'image/png') => ({
    storage: 'media',
    key,
    mediaType,
    bytes: '8',
    digest: `sha256:${key.padEnd(64, '0')}`,
  })
  const BIKE = reference('bike')
  const BOAT = reference('boat', 'image/jpeg')
  // Big enough that its data address is past the string limit of a chat event.
  const LARGE = Uint8Array.from({ length: 6_000 }, (_, index) => index % 251)
  const materialized = (ref: ReturnType<typeof reference>, bytes: Uint8Array) => ({
    reference: ref,
    mime: ref.mediaType,
    bytes,
    measurement: {
      reference: ref,
      bytes: String(bytes.byteLength),
      mediaType: ref.mediaType,
      kind: 'image' as const,
      widthPixels: '2',
      heightPixels: '2',
    },
  })
  const sendFor = (
    record: typeof EDITS | typeof VIDEO,
    endpoint: 'images' | 'videos',
    parameters: GenerationModelRequest['parameters'],
  ) => {
    const paired = sendOf(
      bindGeneration(OWNER, record, SUPPLIER, endpoint),
      requestOf(parameters),
      0,
      {
        maxDecisionBytes: undefined,
        maxProductBytes: 4_194_304,
        json: LIMITS.json,
      },
    )
    if (!('ok' in paired) || isLiveSend(paired.ok)) throw new Error(JSON.stringify(paired))
    return paired.ok
  }
  const bodyOf = (encoded: ReturnType<ReturnType<typeof sendFor>['encode']>) => {
    if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
    return JSON.parse(writeJsonText(encoded.ok.body)) as Record<string, unknown>
  }
  const dataAddress = (mime: string, bytes: Uint8Array) =>
    `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`

  it('names every image it reads, in the order given, and asks for a whole answer without a stream', () => {
    const send = sendFor(EDITS, 'images', [
      { name: 'images', value: [BOAT, BIKE] },
      { name: 'prompt', value: 'put the boat in front' },
    ])
    expect(send.references).toEqual([BOAT, BIKE])
    expect(send.places).toEqual([])
    expect(send.framing).toBe('whole')
    const small = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
    const body = bodyOf(send.encode([materialized(BIKE, LARGE), materialized(BOAT, small)], []))
    expect(body).toEqual({
      model: MODEL,
      prompt: 'put the boat in front',
      input_references: [
        { type: 'image_url', image_url: { url: dataAddress('image/jpeg', small) } },
        { type: 'image_url', image_url: { url: dataAddress('image/png', LARGE) } },
      ],
    })
  })

  it('streams as before when the same model is asked without images', () => {
    const send = sendFor(EDITS, 'images', [{ name: 'prompt', value: 'a blue kettle' }])
    expect(send.references).toEqual([])
    expect(send.framing).toBeUndefined()
    expect(bodyOf(send.encode([], []))).toEqual({
      model: MODEL,
      prompt: 'a blue kettle',
      stream: true,
    })
  })

  it('writes the first and the last frame into one list, each with its frame', () => {
    const send = sendFor(VIDEO, 'videos', [
      { name: 'firstFrame', value: [BIKE] },
      { name: 'lastFrame', value: [BOAT] },
      { name: 'prompt', value: 'the bike turns into a boat' },
    ])
    // A frame does not answer whole: the videos interface keeps following its job.
    expect(send.framing).toBeUndefined()
    const small = new Uint8Array([9, 9, 9])
    const body = bodyOf(send.encode([materialized(BIKE, small), materialized(BOAT, small)], []))
    expect(body['frame_images']).toEqual([
      {
        type: 'image_url',
        image_url: { url: dataAddress('image/png', small) },
        frame_type: 'first_frame',
      },
      {
        type: 'image_url',
        image_url: { url: dataAddress('image/jpeg', small) },
        frame_type: 'last_frame',
      },
    ])
    expect(body).not.toHaveProperty('stream')
  })

  it('reads nothing without images, and answers that the source is absent when images have no reader', async () => {
    const signal = new AbortController().signal
    const words = sendFor(EDITS, 'images', [{ name: 'prompt', value: 'a blue kettle' }])
    expect(await words.media(undefined, signal)).toEqual({ ok: [] })
    const drawn = sendFor(EDITS, 'images', [
      { name: 'images', value: [BIKE] },
      { name: 'prompt', value: 'x' },
    ])
    expect(await drawn.media(undefined, signal)).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-media',
        diagnostic: 'media-source-absent',
      },
    })
  })

  it('refuses to encode a request whose image was not read, rather than leaving it out', () => {
    const send = sendFor(EDITS, 'images', [
      { name: 'images', value: [BIKE, BOAT] },
      { name: 'prompt', value: 'x' },
    ])
    expect(send.encode([materialized(BIKE, new Uint8Array([1]))], [])).toEqual({
      failure: { kind: 'invalid', field: 'request/parameters', reason: 'media-not-read' },
    })
  })
})
