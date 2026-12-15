import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { afterEach, describe, expect, it } from 'vitest'
import type { PiChatBinding, PiFamilyContributions } from '../src/family.ts'
import { bindMessages } from '../src/messages/index.ts'
import { MEDIA_OMITTED_TEXT } from '../src/media-fit.ts'
import type { PiMediaReader } from '../src/media.ts'
import { openNetwork, type NetworkInternals } from '../src/network.ts'
import { createPiTransport, type PiTransport } from '../src/transport.ts'
import {
  LIMITS as ENGINE_LIMITS,
  engineProbe,
  fixedRequest,
  message,
  pictureBlock,
  supplierOf,
  testMeter,
  textBlock,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'
import { END_MARKER, LIMITS as BASE_LIMITS } from './support/test-family.ts'

const KIB = 1024
const PICTURE_BYTES = 48 * KIB
const STEPS = 60
const RECORD = messagesRecord({
  wire: {
    cache: { kind: 'explicit', ttl: '1h' },
    image: { mediaTypes: ['image/png'] },
    thinking: { display: 'summarized' },
    toolNames: { rule: 'underscore/1', maxLength: 64 },
  },
})
const SUPPLIER = supplierOf(RECORD)

const networks: NetworkInternals[] = []
const transports: PiTransport[] = []
afterEach(async () => {
  await Promise.all(transports.splice(0).map(transport => transport.close()))
  await Promise.all(networks.splice(0).map(network => network.close()))
})

/** A conversation of screenshots: each step adds a user turn with one picture, then an answer. */
function conversation(upTo: number, keyOf: (step: number) => string): LlmModelRequest {
  const messages: unknown[] = []
  for (let step = 1; step <= upTo; step++) {
    const key = keyOf(step)
    const ref = {
      storage: 'tests',
      key,
      mediaType: 'image/png',
      bytes: String(PICTURE_BYTES),
      digest: key.padEnd(64, '0'),
    }
    messages.push(
      message(`u${step}`, 'user', [
        textBlock(`t${step}`, `step ${step} `.padEnd(1_200, 'x')),
        pictureBlock(`p${step}`, ref),
      ]),
    )
    if (step < upTo)
      messages.push(
        message(`a${step}`, 'assistant', [
          textBlock(`r${step}`, `done ${step} `.padEnd(1_200, 'y')),
        ]),
      )
  }
  return fixedRequest(RECORD, {
    system: [textBlock('sys', 'You are a careful agent. '.repeat(40))],
    messages,
  })
}

function sender(limit: number | undefined, imageCount?: number) {
  let last: JsonValue | undefined
  const families: PiFamilyContributions = {
    async acquire() {
      const real = bindMessages({
        record: RECORD,
        supplier: SUPPLIER,
        meter: testMeter(RECORD, engineProbe()),
        limits: ENGINE_LIMITS,
        ...(imageCount === undefined ? {} : { imageCount }),
        release: async () => {},
      })
      const kept: PiChatBinding = {
        ...real,
        encode(input) {
          const encoded = real.encode(input)
          if ('ok' in encoded) last = encoded.ok.body
          return encoded
        },
      }
      return { ok: kept }
    },
  }
  const reader: PiMediaReader = async reference => {
    const seed = [...reference.key].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 251
    const bytes = new Uint8Array(PICTURE_BYTES).fill(seed)
    return {
      ok: {
        mediaType: 'image/png',
        bytes,
        measurement: {
          reference,
          bytes: String(bytes.byteLength),
          mediaType: 'image/png',
          kind: 'image',
          widthPixels: '640',
          heightPixels: '480',
        },
      },
    }
  }
  const network = openNetwork({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  networks.push(network)
  const built = createPiTransport({
    now: () => Date.now(),
    network: network.handle,
    families,
    routes: {
      [SUPPLIER.provider]: {
        endpoints: { messages: { url: 'https://127.0.0.1:9/v1/messages', endMarker: END_MARKER } },
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits: { ...BASE_LIMITS, ...(limit === undefined ? {} : { maxRequestBytes: limit }) },
    media: reader,
  })
  transports.push(built)
  /** The parts of the body that was sent, in the order a model reads them, without the cache mark. */
  return async (request: LlmModelRequest): Promise<readonly string[]> => {
    const prepared = await built.transport.prepare(request, SUPPLIER, { unaccepted: [] })
    if (!('ok' in prepared)) throw new Error(`prepare failed: ${JSON.stringify(prepared)}`)
    const sent = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in sent)) throw new Error(`materialize failed: ${JSON.stringify(sent.failure)}`)
    await sent.ok.close()
    if (last === undefined) throw new Error('no body was encoded')
    return partsOf(last)
  }
}

function membersOf(value: JsonValue | undefined): ReadonlyMap<string, JsonValue> {
  return new Map(value?.kind === 'object' ? value.entries.map(each => [each.key, each.value]) : [])
}

function partsOf(body: JsonValue): readonly string[] {
  const top = membersOf(body)
  const lists = [top.get('system')]
  const turns = top.get('messages')
  if (turns?.kind === 'array')
    for (const turn of turns.items) lists.push(membersOf(turn).get('content'))
  return lists.flatMap(list =>
    list?.kind !== 'array'
      ? []
      : list.items.map(part =>
          writeJsonText({
            kind: 'object',
            entries: [...membersOf(part)]
              .filter(([key]) => key !== 'cache_control')
              .map(([key, value]) => ({ key, value })),
          }),
        ),
  )
}

type Sent = Readonly<{ parts: readonly string[]; leftOut: readonly number[] }>

async function grow(
  limit: number | undefined,
  keyOf: (step: number) => string,
  imageCount?: number,
) {
  const send = sender(limit, imageCount)
  const sends: Sent[] = []
  for (let step = 1; step <= STEPS; step++) {
    const parts = await send(conversation(step, keyOf))
    const leftOut = parts.flatMap((part, index) =>
      part.includes(MEDIA_OMITTED_TEXT) ? [index] : [],
    )
    sends.push({ parts, leftOut })
  }
  return sends
}

/** The requests that do not read as the one before them plus what was added. */
function breaks(sends: readonly Sent[]): readonly number[] {
  return sends.flatMap((now, index) => {
    const before = sends[index - 1]
    if (before === undefined) return []
    const same = before.parts.every((part, at) => now.parts[at] === part)
    return same ? [] : [index + 1]
  })
}

const distinct = (step: number): string => `shot-${step}`

describe('a conversation that only grows, sent again and again', () => {
  it('reads as the request before it plus what was added, while nothing is left out', async () => {
    const sends = await grow(undefined, distinct)
    expect(breaks(sends)).toEqual([])
    expect(sends.at(-1)?.leftOut).toEqual([])
  })

  it('leaves out only the oldest images, and an image left out stays left out', async () => {
    const sends = await grow(640 * KIB, distinct)
    expect(sends.at(-1)?.leftOut.length).toBeGreaterThan(40)
    for (const [index, now] of sends.entries()) {
      const before = sends[index - 1]?.leftOut ?? []
      expect(now.leftOut.slice(0, before.length)).toEqual(before)
      // Each step adds a user turn of two parts after the first answer: the pictures sit at 2, 5, 8, …
      expect(now.leftOut).toEqual(now.leftOut.map((_, nth) => 2 + 3 * nth))
    }
  })

  it('changes what it sent before only when it leaves out a whole cell more of the oldest images', async () => {
    const limit = 640 * KIB
    const sends = await grow(limit, distinct)
    const grew = sends.flatMap((now, index) =>
      now.leftOut.length === (sends[index - 1]?.leftOut.length ?? 0) ? [] : [index + 1],
    )
    expect(breaks(sends)).toEqual(grew)
    // A picture weighs a little over 64 KiB on the wire: a cell of 280 KiB holds four or five of them.
    const cells = Math.ceil((STEPS * 66 * KIB) / (280 * KIB))
    expect(grew.length).toBeGreaterThan(5)
    expect(grew.length).toBeLessThanOrEqual(cells)
    const sizes = sends.map(now => now.leftOut.length)
    const jumps = sizes.flatMap((size, index) => {
      const jump = size - (sizes[index - 1] ?? 0)
      return jump === 0 ? [] : [jump]
    })
    expect(Math.min(...jumps)).toBeGreaterThanOrEqual(4)
  })

  it('with a count of images at most, changes what it sent before only when half of that count more goes', async () => {
    const sends = await grow(undefined, distinct, 8)
    const sizes = sends.map(now => now.leftOut.length)
    expect(sizes.every((size, index) => index + 1 - size <= 8)).toBe(true)
    const grew = sizes.flatMap((size, index) =>
      size === (sizes[index - 1] ?? 0) ? [] : [index + 1],
    )
    expect(breaks(sends)).toEqual(grew)
    // The ninth image is one too many: four go, and four more with every fourth image after it.
    expect(grew).toEqual(Array.from({ length: 13 }, (_, index) => 9 + 4 * index))
  })

  it('with a count and a byte limit together, never brings an image back and stays within both', async () => {
    const sends = await grow(640 * KIB, distinct, 12)
    const sizes = sends.map(now => now.leftOut.length)
    for (const [index, now] of sends.entries()) {
      const before = sends[index - 1]?.leftOut ?? []
      expect(now.leftOut.slice(0, before.length)).toEqual(before)
      expect(index + 1 - now.leftOut.length).toBeLessThanOrEqual(12)
    }
    const grew = sizes.flatMap((size, index) =>
      size === (sizes[index - 1] ?? 0) ? [] : [index + 1],
    )
    expect(breaks(sends)).toEqual(grew)
    expect(grew.length).toBeGreaterThan(5)
  })

  it('never brings an image back when the same picture appears again later', async () => {
    const sends = await grow(640 * KIB, step => (step % 7 === 0 ? 'same' : `shot-${step}`))
    expect(sends.at(-1)?.leftOut.length).toBeGreaterThan(40)
    for (const [index, now] of sends.entries()) {
      const before = sends[index - 1]?.leftOut ?? []
      expect(now.leftOut.slice(0, before.length)).toEqual(before)
    }
    const grew = sends.flatMap((now, index) =>
      now.leftOut.length === (sends[index - 1]?.leftOut.length ?? 0) ? [] : [index + 1],
    )
    expect(breaks(sends)).toEqual(grew)
    // The newest place of the repeated picture is sent while its older places are left out.
    const last = sends.at(-1)
    const newest = last?.parts.at(-1 - (STEPS % 7) * 3)
    expect(newest).toContain('"type":"image"')
  })
})
