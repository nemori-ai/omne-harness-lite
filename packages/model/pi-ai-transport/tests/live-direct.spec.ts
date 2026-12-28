import { decodeModelOperationId, type Supplier } from '@omne-harness/model-contract'
import type {
  LiveDevice,
  LiveFact,
  LiveSession,
  MaterializedLiveTransport,
} from '@omne-harness/model-contract/provider'
import { createCharacterTokenizers } from '@omne-harness/model-contract/testing'
import { describe, expect, it } from 'vitest'
import { defineLiveFamily, type LiveRecord } from '../src/family-kit/index.ts'
import { composeFamilies, recordAdoption, recordProvider } from '../src/family-table.ts'
import type { LiveCreate, LiveCreateAnswer } from '../src/live/direct.ts'
import type { LiveSocket } from '../src/live/session.ts'
import { createPiTransport } from '../src/transport.ts'
import { network } from './support/exchange.ts'
import { judgedLive, OPENING, OPENING_INPUT } from './support/live-history.ts'
import { COUNTING } from './support/live-counting.ts'
import { LIMITS } from './support/test-family.ts'

const MODEL = 'gpt-live-1.1'
const OWNER = 'test-live-direct'
const SECRET = 'sk-FAKE-live-direct-0123456789'
const MAKE = 'https://live.test.invalid/v1/live/sessions'
const RECORD: LiveRecord = {
  name: MODEL,
  revision: '1',
  route: { provider: 'openai', model: MODEL },
  status: 'current',
  live: {
    media: [
      { via: 'link', evidence: 'a test record' },
      { via: 'direct', evidence: 'a test record' },
    ],
    voices: ['marin'],
    audioFormats: ['pcm16'],
    maxSessionSeconds: null,
    limits: {
      instructionsTokens: { max: '16384', evidence: 'a test record' },
      historyMessages: { max: '128', evidence: 'a test record' },
      historyTokens: { max: '8192', evidence: 'a test record' },
      commandTokens: { max: '500', evidence: 'a test record' },
    },
    counting: COUNTING,
  },
  profile: { input: ['voice', 'text'], output: ['voice', 'text'], evidence: 'a test record' },
}
const SUPPLIER: Supplier = {
  adoption: recordAdoption(OWNER, RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
}
const operation = (label: string) => {
  const decoded = decodeModelOperationId(`mop_${label}`)
  if (!('ok' in decoded)) throw new Error(label)
  return decoded.ok
}
const direct = (overrides: Readonly<Record<string, unknown>> = {}) =>
  judgedLive({
    suppliers: [SUPPLIER],
    media: { via: 'direct', handshake: 'hs-1' },
    history: OPENING,
    ...overrides,
  })

type Step = Readonly<{ step: string; detail: unknown }>

function world(answer: () => Promise<LiveCreateAnswer>) {
  const steps: Step[] = []
  const sockets: { url: string; headers: Readonly<Record<string, string>>; sent: unknown[] }[] = []
  const listeners: Map<string, ((event: { data?: unknown }) => void)[]>[] = []
  let secrets: ReadonlyMap<string, string> | undefined
  const create: LiveCreate = async input => {
    steps.push({ step: 'create', detail: { ...input, url: input.url.href, signal: undefined } })
    return answer()
  }
  const built = createPiTransport({
    now: () => Date.now(),
    network: network(Buffer.from('')).handle,
    families: composeFamilies([
      defineLiveFamily({
        owner: OWNER,
        endpoint: 'live-sessions',
        records: [RECORD],
        tokenizers: createCharacterTokenizers(),
      }),
    ]),
    routes: {
      openai: {
        endpoints: {
          'live-sessions': { url: 'wss://live.test.invalid/v1/live/sessions', endMarker: null },
          'live-sessions-direct': { url: MAKE, endMarker: null },
        },
        accounting: { place: 'openai', costUnit: 'USD' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => secrets },
    limits: LIMITS,
    liveCreate: create,
    liveSocket: (url, headers) => {
      const own = new Map<string, ((event: { data?: unknown }) => void)[]>()
      listeners.push(own)
      const made = { url: url.href, headers, sent: [] as unknown[] }
      sockets.push(made)
      steps.push({ step: 'attach', detail: { url: url.href, headers } })
      const socket: LiveSocket = {
        send: data => void made.sent.push(JSON.parse(data)),
        close: () => own.get('close')?.forEach(listener => listener({})),
        addEventListener: (type, listener) =>
          void own.set(type, [...(own.get(type) ?? []), listener]),
      }
      return socket
    },
  })
  const device = (given = true): LiveDevice => ({
    offer: 'v=0 offer of the device',
    async answer(sdp) {
      steps.push({ step: 'answer', detail: sdp })
      return given
    },
    notOpened: reason => void steps.push({ step: 'not-opened', detail: reason }),
  })
  async function materialized(
    request = direct(),
    given: LiveDevice | undefined = device(),
  ): Promise<MaterializedLiveTransport> {
    const prepared = await built.transport.prepare(request, SUPPLIER, {
      unaccepted: [],
      ...(given === undefined ? {} : { device: given }),
    })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const done = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in done) || !('open' in done.ok)) throw new Error(JSON.stringify(done))
    return done.ok
  }
  function opened(live: MaterializedLiveTransport, signal = new AbortController().signal) {
    secrets = new Map([['apiKey', SECRET]])
    try {
      return live.open(signal)
    } finally {
      secrets = undefined
    }
  }
  const emit = (type: string, data?: unknown) =>
    listeners
      .at(-1)
      ?.get(type)
      ?.forEach(listener => listener({ data: JSON.stringify(data) }))
  return { built, steps, sockets, materialized, opened, emit, device }
}

const MADE: LiveCreateAnswer = {
  status: 201,
  body: JSON.stringify({
    session: { id: 'live_u2_test' },
    transport: { type: 'webrtc', sdp: 'v=0 answer of the upstream' },
  }),
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

async function read(session: LiveSession, count: number): Promise<LiveFact[]> {
  const facts: LiveFact[] = []
  const it = session.facts[Symbol.asyncIterator]()
  for (let at = 0; at < count; at += 1) {
    const next = await Promise.race([it.next(), settle().then(() => null)])
    if (next === null || next.done === true) break
    facts.push(next.value)
  }
  return facts
}

describe('a direct live session through the transport (C301)', () => {
  it('makes the session once with the offer and the device shut, tells its number, gives the answer, then attaches', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized())
    expect(await read(session, 1)).toEqual([{ kind: 'upstream', session: 'live_u2_test' }])
    await settle()
    expect(w.steps.map(step => step.step)).toEqual(['create', 'answer', 'attach'])
    const [made, answered, attached] = w.steps
    expect(made?.detail).toEqual({
      url: MAKE,
      headers: { authorization: `Bearer ${SECRET}` },
      signal: undefined,
      body: expect.any(String),
    })
    const detail = made?.detail as { body: string } | undefined
    const body: unknown = JSON.parse(String(detail?.body))
    expect(body).toEqual({
      session: {
        model: MODEL,
        instructions: 'Be concise.',
        input: OPENING_INPUT,
        audio: { output: { voice: 'marin' } },
        delegation: { type: 'client' },
        client: { data_channel: { allowed_client_events: [], allowed_server_events: [] } },
      },
      transport: { type: 'webrtc', sdp: 'v=0 offer of the device' },
    })
    expect(answered?.detail).toBe('v=0 answer of the upstream')
    expect(attached?.detail).toEqual({
      url: 'wss://live.test.invalid/v1/live/sessions/live_u2_test/attach',
      headers: { authorization: `Bearer ${SECRET}` },
    })
    await w.built.close()
  })

  it('reads the side channel once per event number, drops the echoed audio, and sends commands there', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized())
    await settle()
    w.emit('open')
    const said = { type: 'session.input_transcript.delta', start_ms: 0, end_ms: 200, delta: 'Hi.' }
    for (const message of [
      { event_id: 'e1', type: 'session.started', session: { id: 'live_u2_test' } },
      { ...said, event_id: 'e2' },
      { ...said, event_id: 'e2' },
      { type: 'session.output_audio.delta', delta: 'AAAA' },
      { type: 'session.input_audio.append', audio: 'AAAA' },
      { event_id: 'e1', type: 'session.started', session: { id: 'live_u2_test' } },
    ])
      w.emit('message', message)
    const id = operation('direct_ctx_1')
    const command = { type: 'say', use: 'speak', about: null, content: [] } as const
    expect(session.input.send(command, id)).toBe('sent')
    w.emit('message', { event_id: 'e3', type: 'session.commentary.appended', client_event_id: id })
    expect(await read(session, 8)).toEqual([
      { kind: 'upstream', session: 'live_u2_test' },
      { kind: 'opened', expiresAt: null },
      {
        kind: 'event',
        event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 200, text: 'Hi.' },
      },
      { kind: 'command', id, outcome: 'accepted' },
    ])
    expect(w.sockets[0]?.sent).toEqual([
      { type: 'session.commentary.append', event_id: id, delegation_id: null, content: '' },
    ])
    expect(session.input.media({ modality: 'voice', bytes: new Uint8Array([1]) })).toBe('dropped')
    await w.built.close()
  })

  it('reads the side channel as segments, a delegation after the segment that asked for it', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized())
    await settle()
    w.emit('open')
    const caller = 'session.input_transcript.delta'
    for (const [at, message] of [
      { type: 'session.started', session: { id: 'live_u2_test' } },
      { type: caller, start_ms: 0, end_ms: 200, delta: ' Find' },
      { type: caller, start_ms: 200, end_ms: 400, delta: ' a train' },
      { type: 'session.output_transcript.delta', start_ms: 300, end_ms: 500, delta: ' Sure.' },
      { type: caller, start_ms: 400, end_ms: 600, delta: ' to Bergen' },
      { type: 'session.delegation.created', offset_ms: 650, delegation: { id: 'd1' } },
    ].entries())
      w.emit('message', { event_id: `s${String(at)}`, ...message })
    const facts = await read(session, 6)
    expect(facts.map(fact => (fact.kind === 'event' ? fact.event : fact.kind))).toEqual([
      'upstream',
      'opened',
      { t: 'transcript', who: 'caller', startMs: 0, endMs: 600, text: 'Find a train to Bergen' },
      { t: 'transcript', who: 'model', startMs: 300, endMs: 500, text: 'Sure.' },
      { t: 'delegation', id: 'd1', offsetMs: 650 },
    ])
    await w.built.close()
  })

  /** The upstream as it was measured: it counts what the session opens with, and says no past its limit. */
  const counting = (most: number, count = (text: string) => text.length) => {
    const asked: number[] = []
    const create = (w: () => Step[]) => async () => {
      const body = JSON.parse((w().at(-1)!.detail as { body: string }).body) as {
        session: { input?: { content: { text: string }[] }[] }
      }
      const items = body.session.input ?? []
      asked.push(items.length)
      const tokens = items.reduce((sum, item) => sum + count(item.content[0]!.text) + 4, 0)
      return tokens <= most ? MADE : refusal('session.input')
    }
    return { asked, create }
  }
  const refusal = (param: string, status = 400): LiveCreateAnswer => ({
    status,
    body: JSON.stringify({ error: { code: 'invalid_value', param, message: 'too much' } }),
  })

  it('asks again with each shorter history the request allows, on the same offer, until one is taken', async () => {
    const upstream = counting(40)
    const w: ReturnType<typeof world> = world(() => upstream.create(() => w.steps)())
    const session = w.opened(await w.materialized(direct({ shorterHistories: [1, 0] })))
    expect(await read(session, 1)).toEqual([{ kind: 'upstream', session: 'live_u2_test' }])
    await settle()
    expect(upstream.asked).toEqual([3, 1])
    expect(w.steps.map(step => step.step)).toEqual(['create', 'create', 'answer', 'attach'])
    const offers = w.steps.slice(0, 2).map(step => {
      const { transport } = JSON.parse((step.detail as { body: string }).body) as {
        transport: { sdp: string }
      }
      return transport.sdp
    })
    expect(new Set(offers)).toEqual(new Set(['v=0 offer of the device']))
    await w.built.close()
  })

  it('opens with no history at all when nothing shorter is taken', async () => {
    const upstream = counting(3)
    const w: ReturnType<typeof world> = world(() => upstream.create(() => w.steps)())
    w.opened(await w.materialized(direct({ shorterHistories: [2, 1, 0] })))
    await settle()
    expect(upstream.asked).toEqual([3, 2, 1, 0])
    expect(w.steps.map(step => step.step).slice(-2)).toEqual(['answer', 'attach'])
    await w.built.close()
  })

  it('tells the device once why no session opened, and the call the fault, with no words left out', async () => {
    const w = world(async () => refusal('session.input'))
    const session = w.opened(await w.materialized())
    expect(await read(session, 2)).toEqual([
      {
        kind: 'refused',
        fault: {
          cause: 'input-rejected',
          diagnostic: expect.stringContaining('session.input: too much'),
          upstreamStatus: '400',
        },
      },
    ])
    expect(w.steps.map(step => [step.step, step.step === 'create' ? null : step.detail])).toEqual([
      ['create', null],
      ['not-opened', 'content'],
    ])
    await w.built.close()
  })

  it.each([
    [
      'a key that is wrong',
      401,
      { type: 'invalid_request_error', code: 'invalid_api_key', param: null },
      'credential',
    ],
    ['an empty account', 429, { code: 'insufficient_quota', param: null }, 'quota'],
    ['too many asked', 429, { code: 'rate_limit_exceeded', param: null }, 'throttled'],
    ['no such model', 400, { code: 'invalid_model', param: 'session.model' }, 'model'],
    [
      'instructions too long',
      400,
      { code: 'invalid_value', param: 'session.instructions' },
      'content',
    ],
    ['a fault of the upstream', 503, { code: 'server_error', param: null }, 'upstream'],
    [
      'an offer it does not read',
      400,
      { code: 'invalid_value', param: 'transport.sdp' },
      'unknown',
    ],
  ])('asks only once for %s, and says which kind it is', async (_name, status, error, reason) => {
    const body = JSON.stringify({ error: { ...error, message: 'no' } })
    const w = world(async () => ({ status, body }))
    w.opened(await w.materialized(direct({ shorterHistories: [1, 0] })))
    await settle()
    expect(w.steps.map(step => step.step)).toEqual(['create', 'not-opened'])
    expect(w.steps[1]?.detail).toBe(reason)
    await w.built.close()
  })

  it('never asks again after an answer that is not known: a session may have been made', async () => {
    for (const answer of [
      () => Promise.reject(new Error('reset')),
      async () => ({ status: 201, body: 'cut' }),
    ]) {
      const w = world(answer)
      w.opened(await w.materialized(direct({ shorterHistories: [1, 0] })))
      await settle()
      expect(w.steps.map(step => step.step)).toEqual(['create', 'not-opened'])
      expect(w.steps[1]?.detail).toBe('unknown')
      await w.built.close()
    }
  })

  it('tells the device an answer not known once, as unknown, without making the session again', async () => {
    const w = world(() => Promise.reject(new Error('timeout')))
    const session = w.opened(await w.materialized())
    expect(await read(session, 2)).toEqual([])
    expect(w.steps.map(step => step.step)).toEqual(['create', 'not-opened'])
    expect(w.steps[1]?.detail).toBe('unknown')
    const stopped = world(() => new Promise<LiveCreateAnswer>(() => {}))
    const stop = new AbortController()
    stopped.opened(await stopped.materialized(), stop.signal)
    await settle()
    stop.abort()
    expect(
      stopped.steps.map(step => [step.step, step.step === 'create' ? null : step.detail]),
    ).toEqual([
      ['create', null],
      ['not-opened', 'unknown'],
    ])
    await w.built.close()
    await stopped.built.close()
  })

  it('ends without attaching when the device was not given the answer', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized(direct(), w.device(false)))
    expect(await read(session, 3)).toEqual([{ kind: 'upstream', session: 'live_u2_test' }])
    expect(w.steps.map(step => step.step)).toEqual(['create', 'answer'])
    await w.built.close()
  })

  it('ends with the final usage when the side channel says the session closed', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized())
    await settle()
    w.emit('open')
    w.emit('message', {
      event_id: 'e9',
      type: 'session.closed',
      reason: 'remote_hangup',
      usage: { seconds: 15 },
    })
    const facts = await read(session, 4)
    expect(facts.map(fact => fact.kind)).toEqual(['upstream', 'account', 'closed'])
    expect(facts[1]).toMatchObject({ value: { usage: [{ name: 'session', lexeme: '15' }] } })
    await w.built.close()
  })

  it('gives the device nothing that holds the key', async () => {
    const w = world(async () => MADE)
    const session = w.opened(await w.materialized())
    await settle()
    w.emit('open')
    w.emit('message', { event_id: 'e1', type: 'session.started' })
    const facts = await read(session, 3)
    const told = w.steps.filter(step => step.step !== 'create' && step.step !== 'attach')
    expect(told).toEqual([{ step: 'answer', detail: 'v=0 answer of the upstream' }])
    expect(JSON.stringify([told, facts])).not.toContain(SECRET)
    await w.built.close()
  })

  it('refuses a direct request without a device, and a device on a request over the link', async () => {
    const w = world(async () => MADE)
    const refusal = { failure: { kind: 'invalid', field: 'request.media', reason: 'device' } }
    const prepared = await w.built.transport.prepare(direct(), SUPPLIER, { unaccepted: [] })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    expect(await prepared.ok.materialize(new AbortController().signal)).toEqual(refusal)
    const link = judgedLive({ suppliers: [SUPPLIER] })
    const over = await w.built.transport.prepare(link, SUPPLIER, {
      unaccepted: [],
      device: w.device(),
    })
    if (!('ok' in over)) throw new Error(JSON.stringify(over))
    expect(await over.ok.materialize(new AbortController().signal)).toEqual(refusal)
    expect(w.steps).toEqual([])
    await w.built.close()
  })
})

describe('the start of a session over the link', () => {
  it('says the same bytes as before a request could go direct', async () => {
    const sent: string[] = []
    const built = createPiTransport({
      now: () => Date.now(),
      network: network(Buffer.from('')).handle,
      families: composeFamilies([
        defineLiveFamily({
          owner: OWNER,
          endpoint: 'live-sessions',
          records: [RECORD],
          tokenizers: createCharacterTokenizers(),
        }),
      ]),
      routes: {
        openai: {
          endpoints: {
            'live-sessions': { url: 'wss://live.test.invalid/v1/live/sessions', endMarker: null },
          },
          accounting: { place: 'openai', costUnit: 'USD' },
          auth: null,
        },
      },
      credential: { read: () => new Map() },
      limits: LIMITS,
      liveSocket: () => {
        const open: ((event: { data?: unknown }) => void)[] = []
        queueMicrotask(() => open.forEach(listener => listener({})))
        return {
          send: data => void sent.push(data),
          close: () => {},
          addEventListener: (type, listener) => void (type === 'open' && open.push(listener)),
        }
      },
    })
    const prepared = await built.transport.prepare(
      judgedLive({ suppliers: [SUPPLIER], history: OPENING }),
      SUPPLIER,
      { unaccepted: [] },
    )
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const live = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in live) || !('open' in live.ok)) throw new Error(JSON.stringify(live))
    live.ok.open(new AbortController().signal)
    await settle()
    expect(sent).toEqual([
      '{"type":"session.start","event_id":"start","session":{"model":"gpt-live-1.1","instructions":"Be concise.","input":[{"type":"message","role":"developer","content":[{"type":"input_text","text":"The caller is Priya Raman."}]},{"type":"message","role":"user","content":[{"type":"input_text","text":"Hi, I am calling about my order."}]},{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Sure, I can help with your order."}]}],"audio":{"format":{"type":"audio/pcm","rate":24000},"output":{"voice":"marin"}},"delegation":{"type":"client"}}}',
    ])
    await built.close()
  })
})
