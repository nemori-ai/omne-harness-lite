import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import type { LlmModelRequest, ModelCountingBasis, Supplier } from '@omne-harness/model-contract'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import type { JsonEntry, JsonValue } from '@omne-harness/json-text'
import type { PreparedTransport } from '@omne-harness/model-contract/provider'
import { afterEach, describe, expect, it } from 'vitest'
import type { PiTransportLimits } from '../src/config.ts'
import type { PiChatBinding, PiFamilyContributions } from '../src/family.ts'
import { MEDIA_OMITTED_TEXT } from '../src/media-fit.ts'
import { imageSubjects, type PiMediaReader } from '../src/media.ts'
import { openNetwork, type NetworkInternals } from '../src/network.ts'
import { createPiTransport, type PiTransport } from '../src/transport.ts'
import {
  adoption,
  END_MARKER,
  LIMITS as BASE_LIMITS,
  REQUEST,
  SUPPLIER,
} from './support/test-family.ts'
import { documentBlock } from './support/chat-record.ts'

const ROUTE_URL = 'https://127.0.0.1:9/v1/chat/completions'
const IMAGE_LIMITS: ModelMediaLimits = {
  mediaTypes: ['image/png'],
  maxBytes: 10_000_000,
  image: null,
}
/** What the media source answers: the original, or a version within the step asked for. */
const ORIGINAL = 4_000
const DERIVATIVES: Readonly<Record<number, number>> = { 2048: 500, 1024: 120, 512: 30 }

function referenceBlock(key: string, id = `block-${key}`): ContentBlock {
  const judged = judgeContentBlock({
    kind: 'image',
    id,
    visibility: { toHuman: true, toModel: true },
    ref: {
      storage: 'tests',
      key,
      mediaType: 'image/png',
      bytes: String(ORIGINAL),
      digest: key.padEnd(64, '0'),
    },
    transcript: null,
  })
  if (!('ok' in judged)) throw new Error(`the test built a refused block: ${judged.rejected}`)
  return judged.ok
}

const PICTURES: LlmModelRequest = {
  ...REQUEST,
  system: [referenceBlock('a'), referenceBlock('b'), referenceBlock('c')],
}

type Probe = { requestBytes?: number; encoded: number }

function binding(supplier: Supplier, probe: Probe): PiChatBinding {
  const counting: ModelCountingBasis = {
    supplier: { adoption: supplier.adoption, provider: supplier.provider, model: supplier.model },
    meter: adoption('meter'),
    tokenization: { kind: 'not-used', method: adoption('method') },
    prompt: { kind: 'provider-private', estimation: adoption('estimation') },
    projection: adoption('projection'),
    mediaTransform: adoption('media-transform'),
    replay: adoption('replay'),
    evidence: adoption('evidence'),
  }
  const refused = {
    kind: 'unsupported' as const,
    field: 'test-family',
    adapter: adoption('family'),
  }
  return {
    supplier,
    endpoint: 'chat-completions',
    adoption: adoption('family'),
    mediaLimits: () => IMAGE_LIMITS,
    ...(probe.requestBytes === undefined ? {} : { requestBytes: probe.requestBytes }),
    counting,
    rules: { plan: () => ({ failure: refused }) },
    meter: {
      basis: counting,
      measure: async () => ({ failure: refused }),
      measureCalibrated: async () => ({ failure: refused }),
    },
    replayFormat: null,
    tools: { convertToModelPayload: () => ({ failure: refused }) },
    encode(input) {
      probe.encoded += 1
      const { request, media, omitted = [] } = input
      const left = new Set(omitted.map(each => each.key))
      const shown: JsonValue[] = media
        .filter(each => !left.has(each.reference.key))
        .map(each => ({
          kind: 'string',
          value: `${each.reference.key}:${Buffer.from(each.bytes).toString('base64')}`,
        }))
      for (const reference of omitted)
        shown.push({ kind: 'string', value: `${reference.key}:${MEDIA_OMITTED_TEXT}` })
      const entries: JsonEntry[] = [
        { key: 'model', value: { kind: 'string', value: supplier.model } },
        { key: 'messages', value: { kind: 'number', lexeme: String(request.messages.length) } },
        { key: 'media', value: { kind: 'array', items: shown } },
      ]
      return {
        ok: {
          body: { kind: 'object', entries },
          representation: {
            kind: 'materialized',
            adoption: adoption('meter-representation'),
            tokenInput: { kind: 'null' },
            media: media.map(each => each.measurement),
            requestBytes: '0',
          },
          diagnostics: [],
          replayPrefix: 'p:test',
          replayCarried: false,
        },
      }
    },
    createDecoder: () => ({ accept: () => ({ ok: [] }), end: () => ({ ok: [] }) }),
    async release() {},
  }
}

type Read = Readonly<{ key: string; step: number | null }>

const networks: NetworkInternals[] = []
const transports: PiTransport[] = []

afterEach(async () => {
  await Promise.all(transports.splice(0).map(transport => transport.close()))
  await Promise.all(networks.splice(0).map(network => network.close()))
})

function setup(
  limit: number | undefined,
  requestBytes?: number,
): {
  reads: Read[]
  prepare(request?: LlmModelRequest): Promise<PreparedTransport>
} {
  const probe: Probe = {
    encoded: 0,
    ...(requestBytes === undefined ? {} : { requestBytes }),
  }
  const families: PiFamilyContributions = {
    async acquire() {
      return { ok: binding(SUPPLIER, probe) }
    },
  }
  const reads: Read[] = []
  const reader: PiMediaReader = async (reference, limits) => {
    const step = limits.image?.maxWidth ?? null
    reads.push({ key: reference.key, step })
    const size = step === null ? ORIGINAL : (DERIVATIVES[step] ?? ORIGINAL)
    const bytes = new Uint8Array(size).fill(0x41)
    return {
      ok: {
        mediaType: 'image/png',
        bytes,
        measurement: {
          reference,
          bytes: String(size),
          mediaType: 'image/png',
          kind: 'image',
          widthPixels: '100',
          heightPixels: '100',
        },
      },
    }
  }
  const network = openNetwork({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  networks.push(network)
  const limits: PiTransportLimits = {
    ...BASE_LIMITS,
    ...(limit === undefined ? {} : { maxRequestBytes: limit }),
  }
  const built = createPiTransport({
    network: network.handle,
    families,
    routes: {
      [SUPPLIER.provider]: {
        endpoints: { 'chat-completions': { url: ROUTE_URL, endMarker: END_MARKER } },
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits,
    media: reader,
  })
  transports.push(built)
  return {
    reads,
    async prepare(request = PICTURES) {
      const prepared = await built.transport.prepare(request, SUPPLIER, { resent: [] })
      if (!('ok' in prepared)) throw new Error(`prepare failed: ${JSON.stringify(prepared)}`)
      return prepared.ok
    },
  }
}

async function materializeOf(prepared: PreparedTransport) {
  const outcome = await prepared.materialize(new AbortController().signal)
  if (!('ok' in outcome)) return outcome
  if (!('start' in outcome.ok)) throw new Error('expected a chat materialization, not a live one')
  return outcome.ok
}

describe('the whole-request limit of an LLM request', () => {
  it('sends a request within the limit as it is, reading each image once', async () => {
    const { reads, prepare } = setup(20_000_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toEqual([
      { key: 'a', step: null },
      { key: 'b', step: null },
      { key: 'c', step: null },
    ])
    expect(sent.receipt.media?.map(medium => medium.bytes)).toEqual(['4000', '4000', '4000'])
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    await sent.close()
  })

  it('cuts the oldest image first and only as far as the limit needs', async () => {
    const { reads, prepare } = setup(12_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads.slice(3)).toEqual([{ key: 'a', step: 2048 }])
    expect(sent.receipt.media?.map(medium => medium.bytes)).toEqual(['500', '4000', '4000'])
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    await sent.close()
  })

  it('replaces an image no step brings under the limit with the line saying so', async () => {
    const { reads, prepare } = setup(6_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads.slice(3)).toEqual([
      { key: 'a', step: 2048 },
      { key: 'a', step: 1024 },
      { key: 'a', step: 512 },
      { key: 'b', step: 2048 },
      { key: 'b', step: 1024 },
    ])
    expect(
      sent.receipt.omitted?.map(each => [each.reference.key, each.reason, each.placeholder]),
    ).toEqual([['a', 'request-over-limit', MEDIA_OMITTED_TEXT]])
    expect(sent.receipt.media?.map(medium => medium.bytes)).toEqual(['120', '4000'])
    await sent.close()
  })

  it('refuses a request no image can bring under the limit, and says how large it was', async () => {
    const { prepare } = setup(100)
    const sent = await materializeOf(await prepare())
    if (!('failure' in sent)) throw new Error('expected a refusal, not a send')
    expect(sent.failure).toMatchObject({
      kind: 'over-limit',
      metric: 'request-bytes',
      limit: '100',
    })
    if (sent.failure.kind !== 'over-limit') throw new Error('expected an over-limit failure')
    expect(Number(sent.failure.actual)).toBeGreaterThan(100)
  })

  it('refuses a request without images that is over the limit, without reading anything', async () => {
    const { reads, prepare } = setup(10)
    const sent = await materializeOf(await prepare(REQUEST))
    if (!('failure' in sent) || sent.failure.kind !== 'over-limit')
      throw new Error(`expected an over-limit refusal: ${JSON.stringify(sent)}`)
    expect([sent.failure.metric, sent.failure.limit, reads]).toEqual(['request-bytes', '10', []])
    expect(Number(sent.failure.actual)).toBeGreaterThan(10)
  })

  it('sends a body exactly at the limit, and refuses it one byte under', async () => {
    const measured = await materializeOf(await setup(10).prepare(REQUEST))
    if (!('failure' in measured) || measured.failure.kind !== 'over-limit')
      throw new Error('expected the measuring refusal')
    const size = Number(measured.failure.actual)
    const at = await materializeOf(await setup(size).prepare(REQUEST))
    if ('failure' in at)
      throw new Error(`expected a send at the limit: ${JSON.stringify(at.failure)}`)
    await at.close()
    const under = await materializeOf(await setup(size - 1).prepare(REQUEST))
    expect('failure' in under && under.failure).toMatchObject({
      kind: 'over-limit',
      actual: String(size),
    })
  })

  it('reads a picture that appears again once, and names it once in the receipt', async () => {
    const repeated: LlmModelRequest = {
      ...REQUEST,
      system: [
        referenceBlock('a', 'block-a-old'),
        referenceBlock('b'),
        referenceBlock('a', 'block-a-new'),
      ],
    }
    const { reads, prepare } = setup(undefined)
    const sent = await materializeOf(await prepare(repeated))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toEqual([
      { key: 'a', step: null },
      { key: 'b', step: null },
    ])
    expect(sent.receipt.media?.map(each => each.reference.key)).toEqual(['a', 'b'])
    await sent.close()
  })

  it('cuts an older picture before one that appears again later', async () => {
    const repeated: LlmModelRequest = {
      ...REQUEST,
      system: [
        referenceBlock('a', 'block-a-old'),
        referenceBlock('b'),
        referenceBlock('a', 'block-a-new'),
      ],
    }
    const sent = await materializeOf(await setup(10_000).prepare(repeated))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(each => [each.reference.key, each.bytes])).toEqual([
      ['a', '4000'],
      ['b', '500'],
    ])
    await sent.close()
  })

  it('keeps every place a repeated picture appears, and omits the older picture instead', async () => {
    const repeated: LlmModelRequest = {
      ...REQUEST,
      system: [
        referenceBlock('a', 'block-a-old'),
        referenceBlock('b'),
        referenceBlock('a', 'block-a-new'),
      ],
    }
    const sent = await materializeOf(await setup(4_200).prepare(repeated))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(each => [each.reference.key, each.bytes])).toEqual([
      ['a', '500'],
    ])
    expect(sent.receipt.omitted?.map(each => [each.reference.key, each.reason])).toEqual([
      ['b', 'request-over-limit'],
    ])
    await sent.close()
  })

  it('fits only the images of a request, never a document it refers to', () => {
    const document = judgeContentBlock(documentBlock('d'))
    if (!('ok' in document)) throw new Error('the test built a refused document block')
    const request = { ...REQUEST, system: [document.ok, referenceBlock('a')] }
    expect(imageSubjects(request).map(each => each.key)).toEqual(['a'])
  })

  it('takes the limit the profile declares over the one the deployment gives', async () => {
    const { reads, prepare } = setup(100, 20_000_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toHaveLength(3)
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    await sent.close()
  })

  it('sends without a limit when neither the profile nor the deployment gives one', async () => {
    const { reads, prepare } = setup(undefined)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toHaveLength(3)
    await sent.close()
  })
})
