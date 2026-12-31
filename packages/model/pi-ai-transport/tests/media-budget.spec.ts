import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import type { LlmModelRequest, ModelCountingBasis, Supplier } from '@omne-harness/model-contract'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import type { JsonEntry, JsonValue } from '@omne-harness/json-text'
import type { PreparedTransport } from '@omne-harness/model-contract/provider'
import { afterEach, describe, expect, it } from 'vitest'
import type { PiTransportLimits } from '../src/config.ts'
import type { PiChatBinding, PiFamilyContributions } from '../src/family.ts'
import {
  IMAGE_PART_OVERHEAD_BYTES,
  MEDIA_OMITTED_TEXT,
  SOUND_OMITTED_TEXT,
  base64Bytes,
} from '../src/media-fit.ts'
import type { PiMediaReader } from '../src/media.ts'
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
const ORIGINAL = 4_000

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

type Probe = { requestBytes?: number; imageCount?: number; encoded: number; refuseEncode?: boolean }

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
    mediaLimits: reference =>
      reference.mediaType === 'application/pdf'
        ? { mediaTypes: ['application/pdf'], maxBytes: 10_000_000, image: null }
        : reference.mediaType === 'audio/wav'
          ? { mediaTypes: ['audio/wav'], maxBytes: 10_000_000, image: null }
          : IMAGE_LIMITS,
    ...(probe.requestBytes === undefined ? {} : { requestBytes: probe.requestBytes }),
    ...(probe.imageCount === undefined ? {} : { imageCount: probe.imageCount }),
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
      if (probe.refuseEncode === true) return { failure: refused }
      const { request, media, omitted = new Set() } = input
      const blocks = [
        ...request.system,
        ...request.messages.flatMap(message => message.blocks as readonly ContentBlock[]),
      ]
      const shown: JsonValue[] = blocks.flatMap(block => {
        if (!('ref' in block)) return []
        const read = media.find(each => each.reference.key === block.ref.key)
        const value = omitted.has(block)
          ? block.kind === 'voice'
            ? SOUND_OMITTED_TEXT
            : MEDIA_OMITTED_TEXT
          : read === undefined
            ? 'NOT READ'
            : Buffer.from(read.bytes).toString('base64')
        return [{ kind: 'string', value: `${block.ref.key}:${value}` }]
      })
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
          systemMessages: 0,
          replayPrefix: 'p:test',
          carried: [],
        },
      }
    },
    createDecoder: () => ({ accept: () => ({ ok: [] }), end: () => ({ ok: [] }) }),
    async release() {},
  }
}

const networks: NetworkInternals[] = []
const transports: PiTransport[] = []

afterEach(async () => {
  await Promise.all(transports.splice(0).map(transport => transport.close()))
  await Promise.all(networks.splice(0).map(network => network.close()))
})

function setup(
  limit: number | undefined,
  requestBytes?: number,
  faults: Readonly<{
    unreadable?: string
    refuseEncode?: boolean
    imageCount?: number
    carried?: number
  }> = {},
): {
  reads: string[]
  encodes(): number
  prepare(request?: LlmModelRequest, requestBytes?: string): Promise<PreparedTransport>
} {
  const probe: Probe = {
    encoded: 0,
    ...(requestBytes === undefined ? {} : { requestBytes }),
    ...(faults.refuseEncode === undefined ? {} : { refuseEncode: faults.refuseEncode }),
    ...(faults.imageCount === undefined ? {} : { imageCount: faults.imageCount }),
  }
  const families: PiFamilyContributions = {
    async acquire() {
      return { ok: binding(SUPPLIER, probe) }
    },
  }
  const reads: string[] = []
  const reader: PiMediaReader = async reference => {
    reads.push(reference.key)
    if (reference.key === faults.unreadable) return { failure: { kind: 'material-unavailable' } }
    const pdf = reference.mediaType === 'application/pdf'
    const sound = reference.mediaType === 'audio/wav'
    const bytes = new Uint8Array(pdf || sound ? Number(reference.bytes) : ORIGINAL).fill(0x41)
    const measured = { reference, bytes: String(bytes.byteLength), mediaType: reference.mediaType }
    return {
      ok: {
        mediaType: reference.mediaType,
        bytes,
        measurement: pdf
          ? { ...measured, kind: 'file' }
          : sound
            ? { ...measured, kind: 'voice', durationMs: '1000', sampleRate: '16000', channels: '1' }
            : { ...measured, kind: 'image', widthPixels: '100', heightPixels: '100' },
      },
    }
  }
  const network = openNetwork({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  networks.push(network)
  const limits: PiTransportLimits = {
    ...BASE_LIMITS,
    ...(limit === undefined ? {} : { maxRequestBytes: limit }),
    ...(faults.carried === undefined ? {} : { carriedMediaBytes: faults.carried }),
  }
  const built = createPiTransport({
    now: () => Date.now(),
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
    encodes: () => probe.encoded,
    async prepare(request = PICTURES, requestBytes) {
      const prepared = await built.transport.prepare(request, SUPPLIER, {
        unaccepted: [],
        ...(requestBytes === undefined ? {} : { requestBytes }),
      })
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

function pictures(...keys: readonly string[]): LlmModelRequest {
  return { ...REQUEST, system: keys.map((key, index) => referenceBlock(key, `block-${index}`)) }
}

describe('the whole-request limit of an LLM request', () => {
  it('sends a request within the limit as it is, reading each image once', async () => {
    const { reads, encodes, prepare } = setup(20_000_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect([...reads].sort()).toEqual(['a', 'b', 'c'])
    expect(sent.receipt.media?.map(medium => [medium.reference.key, medium.bytes])).toEqual([
      ['a', '4000'],
      ['b', '4000'],
      ['c', '4000'],
    ])
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    // Once without the images, to learn what they may take; once as it is sent.
    expect(encodes()).toBe(2)
    await sent.close()
  })

  it('leaves out the oldest images, a whole cell of them, and says so in their place', async () => {
    // An eighth of 16000 is kept for the rest: 14000 take the two newest of three images of 5592.
    // Cells of 7000 begin at the first and the third image: the kept ones begin at the third.
    const { prepare } = setup(16_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(medium => [medium.reference.key, medium.bytes])).toEqual([
      ['c', '4000'],
    ])
    expect(
      sent.receipt.omitted?.map(each => [each.reference.key, each.reason, each.placeholder]),
    ).toEqual([
      ['a', 'request-over-limit', MEDIA_OMITTED_TEXT],
      ['b', 'request-over-limit', MEDIA_OMITTED_TEXT],
    ])
    await sent.close()
  })

  it('reads the newest images back to the first the budget does not take, and no older one', async () => {
    const { reads, encodes, prepare } = setup(16_000)
    const sent = await materializeOf(await prepare(pictures('a', 'b', 'c', 'd', 'e', 'f')))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toEqual(['f', 'e', 'd'])
    expect(encodes()).toBe(2)
    await sent.close()
  })

  it('keeps every image the budget takes: the kept ones begin at the first image', async () => {
    const { prepare } = setup(20_000)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(medium => medium.reference.key)).toEqual(['a', 'b', 'c'])
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    await sent.close()
  })

  it('keeps the images that fill the budget to the byte', async () => {
    // An eighth of 12782 is 1598: 11184 are left, and two images of 5592 take all of it.
    const { prepare } = setup(12_782)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(medium => medium.reference.key)).toEqual(['b', 'c'])
    expect(sent.receipt.omitted?.map(each => each.reference.key)).toEqual(['a'])
    await sent.close()
  })

  it('encodes a request without images once', async () => {
    const { encodes, prepare } = setup(20_000_000)
    const sent = await materializeOf(await prepare(REQUEST))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(encodes()).toBe(1)
    await sent.close()
  })

  it('fails with what the media source said when an image under the budget cannot be read', async () => {
    const { reads, prepare } = setup(16_000, undefined, { unreadable: 'c' })
    const sent = await materializeOf(await prepare())
    expect('failure' in sent && sent.failure).toEqual({
      kind: 'media',
      reference: PICTURES.system.flatMap(block => ('ref' in block ? [block.ref] : []))[2],
      reason: 'material-unavailable',
    })
    expect(reads).toEqual(['c'])
  })

  it('fails with what the encoder said when the request cannot be encoded, reading nothing', async () => {
    const { reads, prepare } = setup(16_000, undefined, { refuseEncode: true })
    const sent = await materializeOf(await prepare())
    expect('failure' in sent && sent.failure).toEqual({
      kind: 'unsupported',
      field: 'test-family',
      adapter: adoption('family'),
    })
    expect(reads).toEqual([])
  })

  it('leaves out the same images when the conversation grows, until a whole cell more must go', async () => {
    const left = async (keys: readonly string[]): Promise<readonly string[]> => {
      const sent = await materializeOf(await setup(40_000).prepare(pictures(...keys)))
      if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
      await sent.close()
      return sent.receipt.omitted?.map(each => each.reference.key) ?? []
    }
    const keys = 'abcdefghijklmnopqrstuvwx'.split('')
    const runs: (readonly string[])[] = []
    for (let count = 1; count <= keys.length; count++) runs.push(await left(keys.slice(0, count)))
    // 35000 take six images of 5592; cells of 17500 begin at every third or fourth image.
    for (const [index, now] of runs.entries()) {
      const before = runs[index - 1] ?? []
      expect(now.slice(0, before.length)).toEqual(before)
    }
    const changes = runs.filter((now, index) => now.length !== (runs[index - 1] ?? []).length)
    expect(changes.map(now => now.length)).toEqual([4, 7, 10, 13, 16, 19])
  })

  it('refuses a request whose other bytes alone pass the limit, and says how large it was', async () => {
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

  const repeated: LlmModelRequest = {
    ...REQUEST,
    system: [
      referenceBlock('a', 'block-a-old'),
      referenceBlock('b'),
      referenceBlock('a', 'block-a-new'),
    ],
  }

  it('reads a picture that appears again once, and names it once in the receipt', async () => {
    const { reads, prepare } = setup(undefined)
    const sent = await materializeOf(await prepare(repeated))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toEqual(['a', 'b'])
    expect(sent.receipt.media?.map(each => each.reference.key)).toEqual(['a', 'b'])
    await sent.close()
  })

  it('leaves a picture out at its older place and sends it at its newer one', async () => {
    const { prepare } = setup(16_000)
    const prepared = await prepare(repeated)
    const sent = await materializeOf(prepared)
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(each => [each.reference.key, each.bytes])).toEqual([
      ['a', '4000'],
    ])
    expect(sent.receipt.omitted?.map(each => each.reference.key)).toEqual(['a', 'b'])
    await sent.close()
  })

  it('a document stands on the one line with the images: a cell of the oldest makes room, whoever sent them', async () => {
    const pdf = { storage: 'tests', key: 'pdf', mediaType: 'application/pdf', bytes: '9000' }
    const document = judgeContentBlock(documentBlock('d', { ...pdf, digest: 'f'.repeat(64) }))
    if (!('ok' in document)) throw new Error('the test built a refused document block')
    const request = { ...REQUEST, system: [referenceBlock('a'), document.ok, referenceBlock('b')] }
    const { reads, prepare } = setup(24_000)
    const sent = await materializeOf(await prepare(request))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toEqual(['b', 'pdf', 'a'])
    expect(sent.receipt.media?.map(each => each.reference.key)).toEqual(['b'])
    expect(sent.receipt.omitted?.map(each => each.reference.key)).toEqual(['a', 'pdf'])
    await sent.close()
  })

  it.each([
    ['the deployment', 100, 20_000_000],
    ['the profile', 20_000_000, 100],
  ])('is held to the smaller of the two limits: %s', async (_whose, deployment, profile) => {
    const { prepare } = setup(deployment, profile)
    expect(await materializeOf(await prepare())).toMatchObject({
      failure: { kind: 'over-limit', limit: '100' },
    })
  })

  it('one request is held to less when a larger one was refused', async () => {
    const { prepare } = setup(undefined, 20_000_000)
    const kept = async (requestBytes?: string) => {
      const sent = await materializeOf(await prepare(PICTURES, requestBytes))
      if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
      await sent.close()
      return sent.receipt.media?.map(each => each.reference.key)
    }
    expect(await kept()).toEqual(['a', 'b', 'c'])
    expect(await kept('16000')).toEqual(['c'])
    expect(await kept()).toEqual(['a', 'b', 'c'])
  })

  it('sends without a limit when neither the profile nor the deployment gives one', async () => {
    const { reads, prepare } = setup(undefined)
    const sent = await materializeOf(await prepare())
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(reads).toHaveLength(3)
    await sent.close()
  })
})

describe('the media from earlier that ride along with each request', () => {
  const one = IMAGE_PART_OVERHEAD_BYTES + base64Bytes(ORIGINAL)
  const kept = async (carried: number, ...keys: readonly string[]) => {
    const { prepare } = setup(20_000_000, undefined, { carried })
    const sent = await materializeOf(await prepare(pictures(...keys)))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    await sent.close()
    return sent.receipt.media?.map(each => each.reference.key)
  }

  it('past their budget the oldest are left out, though the request would take them all', async () => {
    expect(await kept(4 * one, 'a', 'b', 'c', 'd')).toEqual(['a', 'b', 'c', 'd'])
    expect(await kept(4 * one, 'a', 'b', 'c', 'd', 'e')).toEqual(['c', 'd', 'e'])
  })

  it('leaves out a cell at a time, so the requests between two cuts each begin as the one before', async () => {
    const starts: (string | undefined)[] = []
    const keys: string[] = []
    for (let index = 0; index < 12; index += 1) {
      keys.push(`k${index}`)
      starts.push((await kept(4 * one, ...keys))?.[0])
    }
    expect(new Set(starts).size).toBeLessThanOrEqual(5)
    expect(starts).toEqual([...starts].sort((a, b) => Number(a?.slice(1)) - Number(b?.slice(1))))
  })

  it('the newest goes whenever the request takes it, however small the budget', async () => {
    expect(await kept(1, 'a', 'b')).toEqual(['b'])
  })
})

describe('the most images a model takes in one request', () => {
  const sentAndLeft = async (
    prepared: PreparedTransport,
  ): Promise<readonly [readonly string[], readonly string[]]> => {
    const sent = await materializeOf(prepared)
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    await sent.close()
    return [
      sent.receipt.media?.map(each => each.reference.key) ?? [],
      sent.receipt.omitted?.map(each => each.reference.key) ?? [],
    ]
  }

  it('sends every image while the request has no more than that', async () => {
    const { prepare } = setup(20_000_000, undefined, { imageCount: 3 })
    expect(await sentAndLeft(await prepare())).toEqual([['a', 'b', 'c'], []])
  })

  it('leaves out the oldest images, a whole cell of them: half of the count', async () => {
    // Of four at most, cells of two begin at the first, third and fifth image.
    const { reads, prepare } = setup(20_000_000, undefined, { imageCount: 4 })
    expect(await sentAndLeft(await prepare(pictures('a', 'b', 'c', 'd', 'e')))).toEqual([
      ['c', 'd', 'e'],
      ['a', 'b'],
    ])
    expect(reads).toEqual(['e', 'd', 'c'])
  })

  it('holds without a byte limit, encoding once and reading only what it sends', async () => {
    const { reads, encodes, prepare } = setup(undefined, undefined, { imageCount: 4 })
    expect(await sentAndLeft(await prepare(pictures('a', 'b', 'c', 'd', 'e', 'f')))).toEqual([
      ['c', 'd', 'e', 'f'],
      ['a', 'b'],
    ])
    expect([reads, encodes()]).toEqual([['c', 'd', 'e', 'f'], 1])
  })

  it('holds together with the bytes: the kept images begin where both are met', async () => {
    // 14000 bytes take two images of 5592, so four must go; the count alone asks for two.
    const { reads, prepare } = setup(16_000, undefined, { imageCount: 4 })
    expect(await sentAndLeft(await prepare(pictures('a', 'b', 'c', 'd', 'e', 'f')))).toEqual([
      ['e', 'f'],
      ['a', 'b', 'c', 'd'],
    ])
    expect(reads).toEqual(['f', 'e', 'd'])
  })

  it('leaves out the same images as the conversation grows, three more at a time of six at most', async () => {
    const keys = 'abcdefghijklmnopqrstuvwx'.split('')
    const sizes: number[] = []
    let before: readonly string[] = []
    for (let count = 1; count <= keys.length; count++) {
      const [sent, left] = await sentAndLeft(
        await setup(20_000_000, undefined, { imageCount: 6 }).prepare(
          pictures(...keys.slice(0, count)),
        ),
      )
      expect(sent.length).toBeLessThanOrEqual(6)
      expect(left.slice(0, before.length)).toEqual(before)
      if (left.length !== before.length) sizes.push(left.length)
      before = left
    }
    expect(sizes).toEqual([3, 6, 9, 12, 15, 18])
  })
})

function soundBlock(key: string, bytes = ORIGINAL): ContentBlock {
  const judged = judgeContentBlock({
    kind: 'voice',
    id: `sound-${key}`,
    visibility: { toHuman: true, toModel: true },
    ref: {
      storage: 'tests',
      key,
      mediaType: 'audio/wav',
      bytes: String(bytes),
      digest: key.padEnd(64, '0'),
    },
    transcript: null,
  })
  if (!('ok' in judged)) throw new Error(`the test built a refused block: ${judged.rejected}`)
  return judged.ok
}
const said = (role: 'tool' | 'user', block: ContentBlock, n: number) =>
  ({
    id: `msg_sound_${String(n)}`,
    role,
    blocks: [block],
  }) as unknown as LlmModelRequest['messages'][number]
function heard(...takes: readonly (readonly [string, number, 'tool' | 'user'])[]): LlmModelRequest {
  return {
    ...REQUEST,
    messages: takes.map(([key, bytes, role], n) => said(role, soundBlock(key, bytes), n)),
  }
}

describe('sounds a tool gave back share the line of the images (#2483)', () => {
  it('leaves out the oldest sounds a tool gave back, as it does images, and says what was left out', async () => {
    const { prepare } = setup(16_000)
    const sent = await materializeOf(
      await prepare(
        heard(['a', ORIGINAL, 'tool'], ['b', ORIGINAL, 'tool'], ['c', ORIGINAL, 'tool']),
      ),
    )
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(medium => medium.reference.key)).toEqual(['c'])
    expect(
      sent.receipt.omitted?.map(each => [each.reference.key, each.reason, each.placeholder]),
    ).toEqual([
      ['a', 'request-over-limit', SOUND_OMITTED_TEXT],
      ['b', 'request-over-limit', SOUND_OMITTED_TEXT],
    ])
    await sent.close()
  })

  it('leaves out the newest sound a tool gave back when it alone does not fit, and still sends', async () => {
    const { reads, prepare } = setup(16_000)
    const sent = await materializeOf(await prepare(heard(['big', 20_000, 'tool'])))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.omitted?.map(each => each.reference.key)).toEqual(['big'])
    expect(Object.hasOwn(sent.receipt, 'media')).toBe(false)
    expect(reads).toEqual(['big'])
    await sent.close()
  })

  it('what a person sent and the request cannot take is left out and named, and the request goes', async () => {
    const { prepare } = setup(16_000)
    const sent = await materializeOf(await prepare(heard(['said', 20_000, 'user'])))
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.omitted).toMatchObject([
      { reference: { key: 'said' }, placeholder: SOUND_OMITTED_TEXT },
    ])
    await sent.close()
  })

  it('counts images only against the image count', async () => {
    const { prepare } = setup(20_000_000, undefined, { imageCount: 1 })
    const sent = await materializeOf(
      await prepare(heard(['a', ORIGINAL, 'tool'], ['b', ORIGINAL, 'tool'])),
    )
    if ('failure' in sent) throw new Error(`expected a send: ${JSON.stringify(sent.failure)}`)
    expect(sent.receipt.media?.map(medium => medium.reference.key)).toEqual(['a', 'b'])
    expect(Object.hasOwn(sent.receipt, 'omitted')).toBe(false)
    await sent.close()
  })
})
