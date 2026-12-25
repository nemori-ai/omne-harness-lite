import type {
  FollowUp,
  LlmModelRequest,
  MaterializationReceipt,
} from '@omne-harness/model-contract'
import { afterEach, describe, expect, it } from 'vitest'
import type { CacheMode } from '../src/cache-mode.ts'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding, PiFamilyContributions } from '../src/family.ts'
import { bindMessages } from '../src/messages/index.ts'
import { openNetwork, type NetworkInternals } from '../src/network.ts'
import { bindResponses } from '../src/responses/index.ts'
import { createPiTransport, type PiTransport } from '../src/transport.ts'
import {
  LIMITS as ENGINE_LIMITS,
  engineProbe,
  fixedRequest,
  message,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'
import { responsesRecord } from './support/responses-record.ts'
import { END_MARKER, LIMITS as BASE_LIMITS } from './support/test-family.ts'

const MODES: readonly CacheMode[] = [
  { kind: 'none' },
  { kind: 'automatic', lifetime: '300' },
  { kind: 'automatic', lifetime: null },
  { kind: 'explicit', ttl: '1h' },
]
const release = async (): Promise<void> => {}

type Bound = Readonly<{ binding: PiChatBinding; record: Parameters<typeof supplierOf>[0] }>
const bound: Readonly<Record<string, (cache: CacheMode) => Bound>> = {
  messages: cache => {
    const base = messagesRecord()
    const record = { ...base, wire: { ...base.wire, cache } }
    const supplier = supplierOf(record)
    const meter = testMeter(record, engineProbe())
    return {
      record,
      binding: bindMessages({ record, supplier, meter, limits: ENGINE_LIMITS, release }),
    }
  },
  responses: cache => {
    const base = responsesRecord()
    const record = { ...base, wire: { ...base.wire, cache } }
    const supplier = supplierOf(record)
    const meter = testMeter(record, engineProbe())
    return {
      record,
      binding: bindResponses({ record, supplier, meter, limits: ENGINE_LIMITS, release }),
    }
  },
  'chat-completions': cache => {
    const base = testRecord()
    const record = { ...base, wire: { ...base.wire, cache } }
    const probe = engineProbe()
    const binding = bindChatCompletions({
      record,
      supplier: supplierOf(record),
      hooks: testHooks(probe),
      meter: testMeter(record, probe),
      limits: ENGINE_LIMITS,
      release,
    })
    return { record, binding }
  },
}
const bindings = Object.fromEntries(
  Object.entries(bound).map(([engine, of]) => [engine, (cache: CacheMode) => of(cache).binding]),
)

describe('what a binding tells of the time its upstream keeps a request by itself', () => {
  it('is the lifetime of an automatic record, measured or not, and nothing for a record that caches by marks or not at all: the same for every engine', () => {
    for (const [engine, bind] of Object.entries(bindings))
      expect([
        engine,
        ...MODES.map(mode => ('kept' in bind(mode) ? bind(mode).kept : 'absent')),
      ]).toEqual([engine, 'absent', '300', null, 'absent'])
  })
})

const networks: NetworkInternals[] = []
const transports: PiTransport[] = []
afterEach(async () => {
  await Promise.all(transports.splice(0).map(transport => transport.close()))
  await Promise.all(networks.splice(0).map(network => network.close()))
})

async function receiptOf(
  engine: string,
  cache: CacheMode,
  followUp?: FollowUp,
): Promise<MaterializationReceipt> {
  const { binding, record } = (bound[engine] as (mode: CacheMode) => Bound)(cache)
  const families: PiFamilyContributions = { acquire: async () => ({ ok: binding }) }
  const network = openNetwork({ maxConnections: 1, idleConnectionTimeoutMs: 1_000 })
  networks.push(network)
  const built = createPiTransport({
    network: network.handle,
    families,
    routes: {
      [binding.supplier.provider]: {
        endpoints: { [engine]: { url: `https://127.0.0.1:9/v1/${engine}`, endMarker: END_MARKER } },
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits: BASE_LIMITS,
    media: async () => ({ failure: { kind: 'unavailable' as const } }) as never,
    now: () => Date.now(),
  })
  transports.push(built)
  const asked = fixedRequest(record, {
    system: [textBlock('sys', 'be careful')],
    messages: ['u1', 'u2'].map(id => message(id, 'user', [textBlock(`t${id}`, `hello ${id}`)])),
  })
  const request: LlmModelRequest =
    followUp === undefined ? asked : { ...asked, chain: { followUp, change: 'none' } }
  const prepared = await built.transport.prepare(request, binding.supplier, { unaccepted: [] })
  if (!('ok' in prepared)) throw new Error(`prepare failed: ${JSON.stringify(prepared)}`)
  const sent = await prepared.ok.materialize(new AbortController().signal)
  if (!('ok' in sent)) throw new Error(`materialize failed: ${JSON.stringify(sent.failure)}`)
  await sent.ok.close()
  return sent.ok.receipt
}

describe('the fingerprint in the receipt of a dispatch to an upstream that caches by itself', () => {
  it('holds the time the record says the upstream keeps the request, beside a prefix without marks', async () => {
    const receipt = await receiptOf('responses', { kind: 'automatic', lifetime: '300' })
    expect(receipt.wire?.prefix.marks).toEqual([])
    expect(receipt.wire?.kept).toBe('300')
    expect(
      (await receiptOf('chat-completions', { kind: 'automatic', lifetime: null })).wire?.kept,
    ).toBeNull()
  })

  it.each(['messages', 'responses', 'chat-completions'])(
    'names the end of the opening a request on %s says will come again, and of no other',
    async engine => {
      const cache: CacheMode =
        engine === 'messages'
          ? { kind: 'explicit', ttl: '1h' }
          : { kind: 'automatic', lifetime: '300' }
      const { wire } = await receiptOf(engine, cache, 'opening')
      expect(wire?.opening?.blocks).toBe(2)
      if (engine === 'messages')
        expect(wire?.prefix.marks).toEqual([
          { at: 2, digest: wire?.opening?.digest, lifetime: '3600' },
        ])
      for (const other of ['none', 'expected', undefined] as const)
        expect((await receiptOf(engine, cache, other)).wire).not.toHaveProperty('opening')
    },
  )

  it('refuses a record that asks for marks on the interface that has none that is read again', async () => {
    await expect(receiptOf('responses', { kind: 'explicit', ttl: '1h' })).rejects.toThrow(
      /"kind":"unsupported","field":"cache-marks"/u,
    )
  })

  it('holds no such time for a record that caches by marks or not at all', async () => {
    const marked = await receiptOf('messages', { kind: 'explicit', ttl: '1h' })
    expect(marked.wire === undefined ? 'no fingerprint' : 'kept' in marked.wire).toBe(false)
    const none = await receiptOf('responses', { kind: 'none' })
    expect(none.wire === undefined ? 'no fingerprint' : 'kept' in none.wire).toBe(false)
  })
})
