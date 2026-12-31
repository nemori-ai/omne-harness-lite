import type { LlmModelRequest, MaterializationReceipt } from '@omne-harness/model-contract'
import type { TransportDispatch } from '@omne-harness/model-contract/provider'
import { afterEach, describe, expect, it } from 'vitest'
import type { PiFamilyContributions } from '../src/family.ts'
import { bindMessages } from '../src/messages/index.ts'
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

const PICTURE_BYTES = 48 * 1024
type MessageId = TransportDispatch['unaccepted'][number]

const RECORD = messagesRecord({
  wire: {
    cache: { kind: 'explicit', ttl: '5m' },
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

/** Each step adds a user turn with one picture; every step but the last has its answer. */
function conversation(upTo: number): LlmModelRequest {
  const messages: unknown[] = []
  for (let step = 1; step <= upTo; step++) {
    const key = `shot-${String(step)}`
    const ref = {
      storage: 'tests',
      key,
      mediaType: 'image/png',
      bytes: String(PICTURE_BYTES),
      digest: key.padEnd(64, '0'),
    }
    messages.push(
      message(`u${String(step)}`, 'user', [
        textBlock(`t${String(step)}`, `step ${String(step)}`),
        pictureBlock(`p${String(step)}`, ref),
      ]),
    )
    if (step < upTo)
      messages.push(
        message(`a${String(step)}`, 'assistant', [textBlock(`r${String(step)}`, 'done')]),
      )
  }
  return fixedRequest(RECORD, { system: [textBlock('sys', 'be careful')], messages })
}

function sender(
  limit?: number,
  now: () => number = () => Date.now(),
  over: Partial<Parameters<typeof bindMessages>[0]> = {},
) {
  const families: PiFamilyContributions = {
    async acquire() {
      return {
        ok: bindMessages({
          record: RECORD,
          supplier: SUPPLIER,
          meter: testMeter(RECORD, engineProbe()),
          limits: ENGINE_LIMITS,
          release: async () => {},
          ...over,
        }),
      }
    },
  }
  const reader: PiMediaReader = async reference => {
    const bytes = new Uint8Array(PICTURE_BYTES).fill(reference.key.length)
    const measurement = {
      reference,
      bytes: String(bytes.byteLength),
      mediaType: 'image/png',
      kind: 'image' as const,
      widthPixels: '640',
      heightPixels: '480',
    }
    return { ok: { mediaType: 'image/png', bytes, measurement } }
  }
  const network = openNetwork({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  networks.push(network)
  const built = createPiTransport({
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
    now,
  })
  transports.push(built)
  return async (
    request: LlmModelRequest,
    continued?: TransportDispatch['continued'],
    unaccepted: TransportDispatch['unaccepted'] = [],
  ): Promise<MaterializationReceipt> => {
    const dispatch = { unaccepted, ...(continued === undefined ? {} : { continued }) }
    const prepared = await built.transport.prepare(request, SUPPLIER, dispatch)
    if (!('ok' in prepared)) throw new Error(`prepare failed: ${JSON.stringify(prepared)}`)
    const sent = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in sent)) throw new Error(`materialize failed: ${JSON.stringify(sent.failure)}`)
    await sent.ok.close()
    return sent.ok.receipt
  }
}

function prefixOf(receipt: MaterializationReceipt) {
  if (receipt.wire === undefined) throw new Error('the receipt has no fingerprint')
  return { kind: 'known' as const, prefix: receipt.wire.prefix, sentAt: null }
}

describe('the fingerprint in the receipt of a dispatch', () => {
  it('tells the reasoning effort of the request, none included, only where the cache keeps the history of each apart', async () => {
    const asked = (effort?: string) =>
      fixedRequest(RECORD, {
        messages: [message('u0', 'user', [textBlock('t0', 'one')])],
        ...(effort === undefined
          ? {}
          : { parameters: [{ kind: 'reasoning-effort', scale: 'unified', value: effort }] }),
      })
    const source = { measuredAt: '2026-12-10', evidence: 'test' }
    const apart = sender(undefined, undefined, { historyPerEffort: source })
    expect((await apart(asked('low'))).wire?.effort).toBe('low')
    expect((await apart(asked())).wire?.effort).toBeNull()
    expect((await sender()(asked('low'))).wire).not.toHaveProperty('effort')
  })

  it('ages the marks of the request it continues by the clock it is given, not by the system clock', async () => {
    const SENT = '2020-01-01T00:00:00.000Z'
    let now = Date.parse(SENT)
    const send = sender(undefined, () => now)
    const continued = { ...prefixOf(await send(conversation(1))), sentAt: SENT }
    const marksOf = async () =>
      (await send(conversation(2), continued)).wire?.prefix.marks.map(mark => mark.at)
    // The end of the first request, block 3, stays in the fingerprint while its five minutes last.
    now += 299_000
    expect(await marksOf()).toEqual([1, 3, 6])
    now += 1_000
    expect(await marksOf()).toEqual([1, 6])
  })

  it('is that of a first request when the dispatch continues none', async () => {
    const send = sender()
    const { wire } = await send(conversation(1))
    expect(wire?.relation).toEqual({ kind: 'first', why: 'declared' })
    // The system block, then the text and the picture of the one turn.
    expect(wire?.prefix.blocks).toBe(3)
    expect(wire?.prefix.marks.map(mark => [mark.at, mark.lifetime])).toEqual([
      [1, '300'],
      [3, '300'],
    ])
    expect(wire?.own).toBeUndefined()
  })

  it('says the request extends the one it continues', async () => {
    const send = sender()
    const first = await send(conversation(1))
    const second = await send(conversation(2), prefixOf(first))
    expect(second.wire?.relation).toEqual({ kind: 'extends' })
  })

  it('says where the request leaves the one it continues, and that leaving a picture out is its own doing', async () => {
    // The limit takes the two pictures of the second request and not all three of the third.
    const send = sender(190 * 1024)
    const second = await send(conversation(2))
    const third = await send(conversation(3), prefixOf(second))
    expect(second.omitted).toBeUndefined()
    expect(third.omitted?.map(each => each.reference.key)).toContain('shot-1')
    // The second request marked the system block and its end: only the first still holds.
    expect(third.wire?.relation).toEqual({
      kind: 'diverges',
      layer: 'history',
      kept: 1,
      keptBytes: String(Buffer.byteLength('{"text":"be careful","type":"text"}')),
    })
    expect(third.wire?.own).toEqual(['media-omitted'])
  })

  it('says leaving out reasoning state is its own doing only when it leaves out more than the request it continues did (D11)', async () => {
    const A = 'msg_aaaaaaaaaaaaaaaaaaaaaa' as MessageId
    const B = 'msg_bbbbbbbbbbbbbbbbbbbbbb' as MessageId
    const send = sender()
    const first = prefixOf(await send(conversation(1)))
    const ownOf = async (continued: TransportDispatch['continued'], unaccepted: MessageId[]) =>
      (await send(conversation(2), continued, unaccepted)).wire?.own
    expect(await ownOf(first, [A])).toEqual(['replay-dropped'])
    expect(await ownOf({ ...first, unaccepted: [A] }, [A])).toBeUndefined()
    expect(await ownOf({ ...first, unaccepted: [A] }, [B, A])).toEqual(['replay-dropped'])
    expect(await ownOf(undefined, [A])).toBeUndefined()
    expect(await ownOf({ kind: 'unreadable' }, [A])).toBeUndefined()
  })

  it('sends the same bytes whatever the dispatch continues, and whether or not it could be read', async () => {
    const send = sender()
    const first = await send(conversation(1))
    const alone = await send(conversation(2))
    const continuing = await send(conversation(2), prefixOf(first))
    const unread = await send(conversation(2), { kind: 'unreadable' })
    expect(continuing.payloadDigest).toBe(alone.payloadDigest)
    expect(unread.payloadDigest).toBe(alone.payloadDigest)
    expect(unread.wire?.relation).toEqual({ kind: 'first', why: 'unreadable' })
  })
})
