import {
  decodeModelOperationId,
  LIVE_REPRESENTATION,
  type DecisionAsk,
  type LiveModelRequest,
  type Supplier,
} from '@omne-harness/model-contract'
import type { MaterializedLiveTransport } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { defineLiveFamily } from '../src/family-kit/index.ts'
import { composeFamilies, recordAdoption, recordProvider } from '../src/family-table.ts'
import type { PiRoute } from '../src/index.ts'
import type { LiveSocket } from '../src/live/session.ts'
import { createPiTransport } from '../src/transport.ts'
import { network } from './support/exchange.ts'
import { createCertificate, startHttpsServer } from './support/https-server.ts'
import { judgedLive, OPENING, OPENING_INPUT } from './support/live-history.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'

const MODEL = 'gpt-live-1.1'
const OWNER = 'test-live'
const RECORD = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openai', model: MODEL },
  status: 'current',
  live: {
    media: [{ via: 'link', evidence: 'a test record' }],
    voices: ['marin'],
    audioFormats: ['pcm16'],
    maxSessionSeconds: null,
    limits: {
      instructionsTokens: { max: '16384', evidence: 'a test record' },
      historyMessages: { max: '128', evidence: 'a test record' },
      historyTokens: { max: '8192', evidence: 'a test record' },
      commandTokens: { max: '500', evidence: 'a test record' },
    },
  },
  profile: { input: ['voice', 'text'], output: ['voice', 'text'], evidence: 'a test record' },
} as const
const SUPPLIER: Supplier = {
  adoption: recordAdoption(OWNER, RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}
const URL_OF = 'wss://live.test.invalid/v1/live/sessions'

function requestOf(overrides: Partial<LiveModelRequest> = {}): LiveModelRequest {
  return {
    kind: 'live',
    profile: REQUEST.profile,
    suppliers: [SUPPLIER],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    source: REQUEST.source,
    input: ['voice', 'text'],
    instructions: 'Be concise.',
    history: [],
    voice: 'marin',
    media: { via: 'link', audio: 'pcm16' },
    ...overrides,
  }
}

function world(route: Partial<PiRoute> = {}) {
  const sockets: { url: string; headers: Readonly<Record<string, string>>; sent: unknown[] }[] = []
  const emitters: ((type: string, data?: unknown) => void)[] = []
  let secrets: ReadonlyMap<string, string> | undefined
  const net = network(Buffer.from(''))
  const built = createPiTransport({
    now: () => Date.now(),
    network: net.handle,
    families: composeFamilies([
      defineLiveFamily({ owner: OWNER, endpoint: 'live-sessions', records: [RECORD] }),
    ]),
    routes: {
      openai: {
        endpoints: { 'live-sessions': { url: URL_OF, endMarker: null } },
        accounting: { place: 'openai', costUnit: 'USD' },
        auth: { kind: 'bearer', item: 'apiKey' },
        ...route,
      },
    },
    credential: { read: () => secrets },
    limits: LIMITS,
    liveSocket: (url, headers) => {
      const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>()
      const made = { url: url.href, headers, sent: [] as unknown[] }
      sockets.push(made)
      emitters.push((type, data) => listeners.get(type)?.forEach(listener => listener({ data })))
      const socket: LiveSocket = {
        send: data => void made.sent.push(JSON.parse(data)),
        close: () => listeners.get('close')?.forEach(listener => listener({})),
        addEventListener: (type, listener) =>
          void listeners.set(type, [...(listeners.get(type) ?? []), listener]),
      }
      return socket
    },
  })
  async function materialized(request = requestOf()): Promise<MaterializedLiveTransport> {
    const prepared = await built.transport.prepare(request, SUPPLIER, { resent: [] })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const done = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in done) || !('open' in done.ok)) throw new Error(JSON.stringify(done))
    return done.ok
  }
  /** Opens inside the window in which the send boundary lets the credential be read. */
  function opened(live: MaterializedLiveTransport, secret: string | null = 'live-secret') {
    secrets = secret === null ? new Map() : new Map([['apiKey', secret]])
    try {
      return live.open(new AbortController().signal)
    } finally {
      secrets = undefined
    }
  }
  const pending = <T>(promise: Promise<T>) =>
    Promise.race([promise.then(() => false), new Promise(resolve => setTimeout(resolve, 20, true))])
  async function prepared(request = requestOf()) {
    const answer = await built.transport.prepare(request, SUPPLIER, { resent: [] })
    if (!('ok' in answer)) throw new Error(JSON.stringify(answer))
    return answer.ok
  }
  return { built, net, sockets, emitters, materialized, opened, prepared, pending }
}

describe('a live session through the transport', () => {
  it('opens with the credential of the window, says the start once open, and receipts the live representation', async () => {
    const w = world()
    const live = await w.materialized()
    expect(live.receipt).toMatchObject({
      supplier: SUPPLIER.adoption,
      representation: LIVE_REPRESENTATION,
    })
    expect(live.receipt.payloadDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(w.sockets).toEqual([])
    w.opened(live)
    expect(w.sockets[0]).toMatchObject({
      url: URL_OF,
      headers: { authorization: 'Bearer live-secret' },
    })
    w.emitters[0]?.('open')
    expect(w.sockets[0]?.sent).toEqual([
      {
        type: 'session.start',
        event_id: 'start',
        session: {
          model: MODEL,
          instructions: 'Be concise.',
          audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } },
          delegation: { type: 'client' },
        },
      },
    ])
    await w.built.close()
  })

  it('reads the transcript as segments, a delegation after the segment that asked for it', async () => {
    const w = world()
    const session = w.opened(await w.materialized())
    const emit = w.emitters[0]!
    emit('open')
    const caller = 'session.input_transcript.delta'
    for (const message of [
      { type: 'session.started', session: {} },
      { type: caller, start_ms: 0, end_ms: 200, delta: ' Find' },
      { type: caller, start_ms: 200, end_ms: 400, delta: ' a train' },
      { type: 'session.output_transcript.delta', start_ms: 300, end_ms: 500, delta: ' Sure.' },
      { type: caller, start_ms: 400, end_ms: 600, delta: ' to Bergen' },
      { type: 'session.delegation.created', offset_ms: 650, delegation: { id: 'd1' } },
      { type: 'session.closed' },
    ])
      emit('message', JSON.stringify(message))
    emit('close')
    const facts: unknown[] = []
    for await (const fact of session.facts)
      facts.push(fact.kind === 'event' ? fact.event : fact.kind)
    expect(facts).toEqual([
      'opened',
      { t: 'transcript', who: 'caller', startMs: 0, endMs: 600, text: 'Find a train to Bergen' },
      { t: 'transcript', who: 'model', startMs: 300, endMs: 500, text: 'Sure.' },
      { t: 'delegation', id: 'd1', offsetMs: 650 },
      'closed',
    ])
    await w.built.close()
  })

  it('asks the questions of the request on the start, and gives an answer out after the segment it weighs (C503)', async () => {
    const w = world()
    const asks = [
      { name: 'farewell', about: 'model', instructions: 'True when: bye.', from: 0.9 },
    ] as const
    const session = w.opened(await w.materialized(requestOf({ asks })))
    const emit = w.emitters[0]!
    emit('open')
    expect(w.sockets[0]?.sent).toEqual([
      {
        type: 'session.start',
        event_id: 'start',
        session: {
          model: MODEL,
          instructions: 'Be concise.',
          audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } },
          delegation: { type: 'client' },
          triggers: [
            {
              type: 'decisions',
              event_type: 'session.output_transcript.delta',
              decisions: {
                questions: [
                  { type: 'predicate', name: 'farewell', instructions: 'True when: bye.' },
                ],
              },
            },
          ],
        },
      },
    ])
    const model = 'session.output_transcript.delta'
    const decided = (source: string, probability: number) => ({
      type: 'decision.event',
      source_event_id: source,
      source_event_type: model,
      event: {
        type: 'decision.completed',
        decision: { answers: [{ type: 'predicate', name: 'farewell', probability }] },
      },
    })
    for (const message of [
      { type: model, start_ms: 0, end_ms: 200, delta: 'Okay,', event_id: 'e1' },
      decided('e1', 0.95),
      { type: model, start_ms: 200, end_ms: 400, delta: ' bye.', event_id: 'e2' },
      decided('e2', 0.92),
      { type: 'session.closed' },
    ])
      emit('message', JSON.stringify(message))
    emit('close')
    const facts: unknown[] = []
    for await (const fact of session.facts)
      facts.push(fact.kind === 'event' ? fact.event : fact.kind)
    expect(facts).toEqual([
      { t: 'transcript', who: 'model', startMs: 0, endMs: 400, text: 'Okay, bye.' },
      { t: 'answer', name: 'farewell', who: 'model', probability: 0.92, startMs: 0, endMs: 400 },
      'closed',
    ])
    await w.built.close()
  })

  it('holds its connection seat until the socket is gone', async () => {
    const w = world()
    const first = await w.materialized()
    const session = w.opened(first)
    const second = w.materialized()
    expect(await w.pending(second)).toBe(true)
    await session.facts[Symbol.asyncIterator]().return?.()
    expect(await w.pending(second)).toBe(false)
    await w.built.close()
  })

  it('frees the seat of a session that never opened when it is closed, and opens a session once', async () => {
    const w = world()
    const never = await w.materialized()
    const second = w.materialized()
    expect(await w.pending(second)).toBe(true)
    await never.close()
    const live = await second
    w.opened(live)
    const again = w.opened(live)
    expect(w.sockets).toHaveLength(1)
    expect(again.input.send(undefined as never, undefined as never)).toBe('closed')
    expect(again.input.media({ modality: 'voice', bytes: new Uint8Array([1]) })).toBe('dropped')
    await w.built.close()
  })

  it('opens a route without auth with no authorization header, and still only inside the window', async () => {
    const w = world({ auth: null })
    const outside = await w.materialized()
    const refused = outside.open(new AbortController().signal)
    expect(w.sockets).toEqual([])
    expect(await refused.facts[Symbol.asyncIterator]().next()).toEqual({
      done: true,
      value: undefined,
    })
    const inside = await w.materialized()
    w.opened(inside, null)
    expect(w.sockets).toEqual([{ url: URL_OF, headers: {}, sent: [] }])
    await w.built.close()
  })

  it('answers unavailable without a seat: cancelled when asked to stop, network-closed when the network went', async () => {
    const w = world()
    const stopped = new AbortController()
    stopped.abort()
    const cancelled = await (await w.prepared()).materialize(stopped.signal)
    const failure = { kind: 'unavailable', dependency: 'connection-capacity' }
    expect(cancelled).toEqual({ failure: { ...failure, diagnostic: 'cancelled' } })
    const later = await w.prepared()
    await w.net.close()
    expect(await later.materialize(new AbortController().signal)).toEqual({
      failure: { ...failure, diagnostic: 'network-closed' },
    })
    await w.built.close()
  })

  it('opens no socket without the secret of its route, and frees the seat', async () => {
    const w = world()
    const live = await w.materialized()
    const session = w.opened(live, null)
    expect(w.sockets).toEqual([])
    expect(await session.facts[Symbol.asyncIterator]().next()).toEqual({
      done: true,
      value: undefined,
    })
    expect(await w.pending(w.materialized())).toBe(false)
    await w.built.close()
  })

  it('opens a session told the history of the request as its input', async () => {
    const w = world()
    const live = await w.materialized(judgedLive({ history: OPENING, suppliers: [SUPPLIER] }))
    w.opened(live)
    w.emitters[0]?.('open')
    expect(w.sockets[0]?.sent).toEqual([
      {
        type: 'session.start',
        event_id: 'start',
        session: {
          model: MODEL,
          instructions: 'Be concise.',
          input: OPENING_INPUT,
          audio: { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'marin' } },
          delegation: { type: 'client' },
        },
      },
    ])
    await w.built.close()
  })

  it.each([
    ['a standby', { standby: { idleSeconds: '30' } }, 'request.standby'],
    [
      'an audio format it does not know',
      { media: { via: 'link', audio: 'opus' } },
      'request.media.audio',
    ],
  ] as const)('refuses %s before anything is sent', async (_case, overrides, field) => {
    const w = world()
    const request = requestOf(overrides as Partial<LiveModelRequest>)
    expect(await w.built.transport.prepare(request, SUPPLIER, { resent: [] })).toEqual({
      failure: { kind: 'unsupported', field, adapter: SUPPLIER.adoption },
    })
    await w.built.close()
  })
})

describe('the route of a live session', () => {
  it('takes only a wss: url for the live interface, and only https: for the others', () => {
    expect(() =>
      world({
        endpoints: {
          'live-sessions': { url: 'https://live.test.invalid/v1/live/sessions', endMarker: null },
        },
      }),
    ).toThrow('each live route url must be a wss: URL without credentials, query or fragment')
    expect(() =>
      world({
        endpoints: { responses: { url: 'wss://live.test.invalid/v1/responses', endMarker: null } },
      }),
    ).toThrow('each route url must be an https: URL without credentials, query or fragment')
  })
})

describe('a companion decisions dispatch on an open live session', () => {
  it('posts decisions-v1 with the credential captured at open, emits decided without splitting transcripts, and rejects HTTP errors', async () => {
    const cert = createCertificate()
    let status = 200
    let body: unknown = {}
    const server = await startHttpsServer(cert, res => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
    const record = {
      ...RECORD,
      live: {
        ...RECORD.live,
        asks: {
          evidence: 'a test record',
          decisionsModel: 'companion-judge',
          decisionsEndpoint: 'decisions-v1' as const,
        },
      },
    }
    const supplier: Supplier = {
      ...SUPPLIER,
      adoption: recordAdoption(OWNER, record),
    }
    let secrets: ReadonlyMap<string, string> | undefined
    const emitters: ((type: string, data?: unknown) => void)[] = []
    const net = network(server.ca, { maxConnections: 2 })
    const built = createPiTransport({
      now: () => Date.now(),
      network: net.handle,
      families: composeFamilies([
        defineLiveFamily({ owner: OWNER, endpoint: 'live-sessions', records: [record] }),
      ]),
      routes: {
        openai: {
          endpoints: {
            'live-sessions': { url: URL_OF, endMarker: null },
            'decisions-v1': { url: new URL('/v1/decisions', server.url).href, endMarker: null },
          },
          accounting: { place: 'openai', costUnit: 'USD' },
          auth: { kind: 'bearer', item: 'apiKey' },
        },
      },
      credential: { read: () => secrets },
      limits: { ...LIMITS, maxDecisionBytes: 8192 },
      liveSocket: () => {
        const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>()
        emitters.push((type, data) => listeners.get(type)?.forEach(listener => listener({ data })))
        return {
          send: () => {},
          close: () => listeners.get('close')?.forEach(listener => listener({})),
          addEventListener: (type, listener) =>
            void listeners.set(type, [...(listeners.get(type) ?? []), listener]),
        }
      },
    })
    try {
      const prepared = await built.transport.prepare(
        requestOf({ suppliers: [supplier] }),
        supplier,
        { resent: [] },
      )
      if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
      const materialized = await prepared.ok.materialize(new AbortController().signal)
      if (!('ok' in materialized) || !('open' in materialized.ok))
        throw new Error(JSON.stringify(materialized))
      secrets = new Map([['apiKey', 'window-only-secret']])
      const session = materialized.ok.open(new AbortController().signal)
      secrets = undefined
      emitters[0]?.('open')
      const facts = session.facts[Symbol.asyncIterator]()
      emitters[0]?.(
        'message',
        JSON.stringify({
          type: 'session.input_transcript.delta',
          start_ms: 0,
          end_ms: 250,
          delta: 'Just',
        }),
      )
      const ask: DecisionAsk = {
        state: { turn: 'bye' },
        questions: {
          closes: { type: 'noul', instructions: 'Did they close?' },
          mode: { type: 'choice', criteria: { hangup: 'hang up', stay: 'stay' } },
          certainty: { type: 'score', criteria: ['low', 'high'] },
        },
      }
      body = {
        model: 'companion-judge',
        answers: [
          { name: 'closes', type: 'predicate', probability: 0.91 },
          { name: 'mode', type: 'choice', choice: 'hangup' },
          { name: 'certainty', type: 'score', score: 1 },
        ],
        usage: { input_tokens: 18, output_tokens: 0 },
      }
      const id1 = decodeModelOperationId('mop_live_decide_1')
      const id2 = decodeModelOperationId('mop_live_decide_2')
      if (!('ok' in id1) || !('ok' in id2)) throw new Error('op id')
      expect(
        session.input.send(
          { type: 'decide', ask, tag: 'silence-a', at: { startMs: 10, endMs: 250 } },
          id1.ok,
        ),
      ).toBe('sent')
      expect(await facts.next()).toEqual({
        done: false,
        value: {
          kind: 'event',
          event: {
            t: 'decided',
            id: id1.ok,
            tag: 'silence-a',
            answers: {
              closes: { type: 'noul', noul: 0.91 },
              mode: { type: 'choice', choice: 'hangup' },
              certainty: { type: 'score', score: 1 },
            },
            startMs: 10,
            endMs: 250,
          },
        },
      })
      expect(await facts.next()).toEqual({
        done: false,
        value: { kind: 'command', id: id1.ok, outcome: 'accepted' },
      })
      expect(server.requests[0]?.headers.authorization).toBe('Bearer window-only-secret')
      expect(JSON.parse(Buffer.from(server.requests[0]!.body).toString('utf8')).model).toBe(
        'companion-judge',
      )
      emitters[0]?.(
        'message',
        JSON.stringify({
          type: 'session.input_transcript.delta',
          start_ms: 250,
          end_ms: 500,
          delta: ' checking.',
        }),
      )
      expect(await facts.next()).toEqual({
        done: false,
        value: {
          kind: 'event',
          event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 500, text: 'Just checking.' },
        },
      })
      status = 503
      expect(session.input.send({ type: 'decide', ask, tag: null, at: null }, id2.ok)).toBe('sent')
      expect(await facts.next()).toEqual({
        done: false,
        value: {
          kind: 'command',
          id: id2.ok,
          outcome: { rejected: { code: 'http-error', message: '503' } },
        },
      })
      await facts.return?.()
    } finally {
      await built.close()
      await net.close()
      await server.close()
      cert.dispose()
    }
  })
})
