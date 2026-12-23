// @module-tag slow — starts an openssl child process and a real local HTTPS server
import { readFileSync } from 'node:fs'
import type { LlmModelRequest, Supplier } from '@omne-harness/model-contract'
import type { JobHandle, SentFact, TransportDispatch } from '@omne-harness/model-contract/provider'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding, PiRoute } from '../src/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import type { NetworkInternals } from '../src/network.ts'
import { bindResponses } from '../src/responses/index.ts'
import { OPENROUTER_ACCOUNTING } from '../src/testing/fixtures.ts'
import { createPiTransport, type PiTransport } from '../src/transport.ts'
import {
  LIMITS as ENGINE_LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  tool,
} from './support/chat-record.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type Certificate,
  type HttpsFixture,
} from './support/https-server.ts'
import { messagesRecord } from './support/messages-record.ts'
import { responsesRecord } from './support/responses-record.ts'
import { LIMITS } from './support/test-family.ts'
import { collect } from './support/transport.ts'

/** Real answers of the gateway's batches, taken on 2026-12-22, one for each interface and one it refused. */
const answer = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/batches/${name}.json`, import.meta.url), 'utf8'))

const release = async () => {}
const chat = testRecord({ serving: { order: ['sail'], reports: ['Sail Research'] } })
const messages = messagesRecord({ serving: { order: ['anthropic'], reports: ['Anthropic'] } })
const responses = responsesRecord({ serving: { order: ['openai'], reports: ['OpenAI'] } })
type Case = Readonly<{
  path: string
  pin: string
  request: LlmModelRequest
  binding: PiChatBinding
}>
const chatProbe = engineProbe()
const CASES: Readonly<Record<'chat' | 'messages' | 'responses', Case>> = {
  chat: {
    path: '/v1/chat/completions',
    pin: 'sail',
    request: fixedRequest(chat, { tools: [tool('read_ticket')] }),
    binding: bindChatCompletions({
      record: chat,
      supplier: supplierOf(chat),
      hooks: testHooks(chatProbe, true),
      meter: testMeter(chat, chatProbe),
      limits: ENGINE_LIMITS,
      release,
    }),
  },
  messages: {
    path: '/v1/messages',
    pin: 'anthropic',
    request: fixedRequest(messages as never, { tools: [tool('get_weather')] }),
    binding: bindMessages({
      record: messages,
      supplier: supplierOf(messages),
      meter: testMeter(messages, engineProbe()),
      limits: ENGINE_LIMITS,
      release,
    }),
  },
  responses: {
    path: '/v1/responses',
    pin: 'openai',
    request: fixedRequest(responses as never, {}),
    binding: bindResponses({
      record: responses,
      supplier: supplierOf(responses),
      meter: testMeter(responses, engineProbe()),
      limits: ENGINE_LIMITS,
      release,
    }),
  },
}

let certificate: Certificate
let server: HttpsFixture
let resources: NetworkInternals
let submitted = { status: 202, body: { id: 'batch-1', status: 'validating' } as object }
let held: { status: number; body: object } = { status: 200, body: {} }
let told = 200

beforeAll(async () => {
  certificate = createCertificate()
  server = await startHttpsServer(certificate, (res, { method, path }) => {
    const { status, body } =
      method === 'POST' && path === '/api/v1/batches'
        ? submitted
        : method === 'GET'
          ? held
          : { status: told, body: {} }
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  })
  resources = network(server.ca)
})
beforeEach(() => {
  submitted = { status: 202, body: { id: 'batch-1', status: 'validating' } }
  held = { status: 200, body: {} }
  told = 200
})
afterAll(async () => {
  await resources.close()
  await server.close()
  certificate.dispose()
})

const signal = () => new AbortController().signal
const own = (path: string) => new URL(path, server.url).href
const handle = (over: Partial<JobHandle> = {}): JobHandle => ({
  id: 'batch-1',
  poll: own('/api/v1/batches/batch-1'),
  result: null,
  cancel: own('/api/v1/batches/batch-1/cancel'),
  ...over,
})

function transportOf(
  { binding }: Case,
  over: Partial<PiRoute> = {},
  maxBytes = 1_048_576,
): PiTransport {
  const endpoint = { endMarker: null }
  return createPiTransport({
    now: () => Date.now(),
    network: resources.handle,
    families: { acquire: async () => ({ ok: binding }) },
    routes: {
      [binding.supplier.provider]: {
        endpoints: {
          'chat-completions': { ...endpoint, url: own('/api/v1/chat/completions') },
          messages: { ...endpoint, url: own('/api/v1/messages') },
          responses: { ...endpoint, url: own('/api/v1/responses') },
        },
        accounting: OPENROUTER_ACCOUNTING,
        auth: { kind: 'bearer', item: 'apiKey' },
        batches: {
          url: own('/api/v1/batches'),
          paths: {
            'chat-completions': '/v1/chat/completions',
            messages: '/v1/messages',
            responses: '/v1/responses',
          },
          cancels: true,
        },
        ...over,
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits: { ...LIMITS, json: { ...LIMITS.json, maxBytes, maxStringLength: maxBytes } },
  })
}

async function send(
  each: Case,
  dispatch: TransportDispatch,
  over: Partial<PiRoute> = {},
): Promise<readonly SentFact[]> {
  const { transport } = transportOf(each, over)
  const prepared = await transport.prepare(each.request, each.binding.supplier, dispatch)
  if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared.failure))
  const made = await prepared.ok.materialize(signal())
  if (!('ok' in made) || !('start' in made.ok)) throw new Error('not materialized')
  const facts = await collect(made.ok.start(signal()))
  await prepared.ok.close()
  return facts
}

const sent = () => JSON.parse(Buffer.from(server.requests.at(-1)?.body ?? []).toString('utf8'))

describe('a chat request submitted as a batch of one', () => {
  it.each(['chat', 'messages', 'responses'] as const)(
    'puts the %s body under the head the gateway reads first, pinned beside the model, with nothing a batch refuses',
    async name => {
      const each = CASES[name]
      const batched = await send(each, { unaccepted: [], batch: true })
      const seen = server.requests.at(-1)
      const envelope = sent()
      expect([seen?.method, seen?.path]).toEqual(['POST', '/api/v1/batches'])
      expect(seen?.headers.authorization).toBe('Bearer test-secret')
      expect(Object.keys(envelope)).toEqual(['endpoint', 'model', 'provider', 'requests'])
      expect(envelope).toMatchObject({
        endpoint: each.path,
        model: each.binding.supplier.model,
        provider: { only: [each.pin], allow_fallbacks: false },
        requests: [{ custom_id: 'one' }],
      })
      expect(batched).toEqual([
        { kind: 'response', request: null },
        { kind: 'submitted', job: handle() },
      ])

      await send(each, { unaccepted: [] })
      const { stream, provider, ...streamed } = sent()
      expect([stream, provider.order]).toEqual([true, [each.pin]])
      if (name === 'messages') {
        expect(streamed.thinking.block_binding).toBeDefined()
        delete streamed.thinking.block_binding
      }
      expect(envelope.requests[0].body).toEqual(streamed)
    },
  )

  it('is stopped nowhere when the provider stops no batch, and unsupported where it takes none', async () => {
    const each = CASES.chat
    const { batches } = routeOf(each)
    const kept = await send(
      each,
      { unaccepted: [], batch: true },
      { batches: { ...batches, cancels: false } },
    )
    expect(kept.at(-1)).toEqual({ kind: 'submitted', job: handle({ cancel: null }) })
    for (const over of [
      { batches: undefined },
      { batches: { ...batches, paths: { messages: '/v1/messages' } } },
    ]) {
      const { transport } = transportOf(each, over as Partial<PiRoute>)
      expect(
        await transport.prepare(each.request, each.binding.supplier, {
          unaccepted: [],
          batch: true,
        }),
      ).toMatchObject({ failure: { kind: 'unsupported', field: 'route.batches' } })
    }
  })

  it('ends as failed when the gateway refuses it, with its words, and when its answer names no batch', async () => {
    submitted = { status: 400, body: { error: { message: 'No batch variant for this model.' } } }
    expect((await send(CASES.chat, { unaccepted: [], batch: true })).at(-1)).toMatchObject({
      termination: {
        kind: 'failed',
        fault: {
          cause: 'input-rejected',
          diagnostic: 'http-400: No batch variant for this model.',
        },
      },
    })
    submitted = { status: 202, body: { status: 'validating' } }
    expect((await send(CASES.chat, { unaccepted: [], batch: true })).at(-1)).toMatchObject({
      termination: { kind: 'failed', fault: { diagnostic: 'batch-submission-without-id' } },
    })
  })
})

function routeOf(_each: Case): Readonly<{ batches: NonNullable<PiRoute['batches']> }> {
  return {
    batches: {
      url: own('/api/v1/batches'),
      paths: { 'chat-completions': '/v1/chat/completions' },
      cancels: true,
    },
  }
}

async function follow(each: Case, job = handle(), maxBytes?: number) {
  const { transport } = transportOf(each, {}, maxBytes)
  const said = await transport.follow?.(each.request, each.binding.supplier, job, signal())
  if (said === undefined) throw new Error('the transport follows no job')
  return said.kind === 'finished' ? collect(said.facts) : said
}
const failedWith = (diagnostic: string, more: object = {}) => [
  {
    kind: 'ended',
    termination: { kind: 'failed', fault: expect.objectContaining({ diagnostic, ...more }) },
  },
]
const costs = (facts: readonly SentFact[]) =>
  facts.flatMap(fact => (fact.kind === 'account' ? [[fact.value.place, ...fact.value.cost]] : []))

describe('a batch of one that is followed', () => {
  it.each([
    ['chat', 'chat-tool', ['tool_call'], 'tool-suggestions', '0.00001825', 'Sail Research'],
    [
      'messages',
      'messages-thinking-tool',
      ['thinking', 'tool_call', 'reasoning_state'],
      'tool-suggestions',
      '0.00006875',
      'Anthropic',
    ],
    ['responses', 'responses-text', ['text', 'reasoning_state'], 'stop', '0.000107', 'OpenAI'],
  ] as const)(
    'reads the real %s result by its own decoder, with the cost its batch reports',
    async (name, fixture, kinds, reason, lexeme, served) => {
      held = { status: 200, body: answer(fixture) }
      const facts = await follow(CASES[name])
      if (!Array.isArray(facts)) throw new Error(JSON.stringify(facts))
      expect(facts.flatMap(fact => (fact.kind === 'block-seal' ? [fact.block.kind] : []))).toEqual(
        kinds,
      )
      expect(costs(facts)).toEqual([
        [
          `openrouter/${served}`,
          { state: 'known', lexeme, unit: 'openrouter-credit', source: 'billable' },
        ],
      ])
      expect(facts.at(-1)).toEqual({ kind: 'ended', termination: { kind: 'completed', reason } })
      const seen = server.requests.at(-1)
      expect([seen?.method, seen?.path]).toEqual(['GET', '/api/v1/batches/batch-1'])
    },
  )

  it('is still going in every state before its last, and while its results are not there yet', async () => {
    for (const status of ['validating', 'in_progress', 'finalizing', 'cancelling']) {
      held = { status: 200, body: { status, results: null } }
      expect(await follow(CASES.chat)).toEqual({ kind: 'running' })
    }
    held = { status: 200, body: { status: 'completed', results: null } }
    expect(await follow(CASES.chat)).toEqual({ kind: 'running' })
  })

  it('ends as failed with the words of the gateway when it failed, expired, or its request did', async () => {
    held = { status: 200, body: answer('messages-refused') }
    expect(await follow(CASES.messages)).toEqual(
      failedWith(
        "batch-failed: Batch request 'one' sets 'max_tokens' below 1; each batched request must allow at least 1 output token.",
      ),
    )
    held = { status: 200, body: { status: 'expired', results: null } }
    expect(await follow(CASES.chat)).toEqual(failedWith('batch-expired'))
    const only = (result: object) => ({
      status: 'completed',
      results: [{ custom_id: 'one', ...result }],
    })
    held = { status: 200, body: only({ response: null, error: { message: 'too busy' } }) }
    expect(await follow(CASES.chat)).toEqual(failedWith('batch-request-failed: too busy'))
    held = {
      status: 200,
      body: only({ response: { status_code: 429, body: { error: { message: 'slow down' } } } }),
    }
    expect(await follow(CASES.chat)).toEqual(
      failedWith('batch-request-failed: slow down', { upstreamStatus: '429', throttled: true }),
    )
    held = { status: 200, body: { status: 'completed', results: [{ custom_id: 'other' }] } }
    expect(await follow(CASES.chat)).toEqual(failedWith('batch-completed'))
  })

  it('ends as interrupted when it was cancelled, but keeps a reply it had finished before that', async () => {
    held = { status: 200, body: { status: 'cancelled', results: null } }
    expect(await follow(CASES.chat)).toEqual([
      { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
    ])
    held = { status: 200, body: { ...answer('chat-tool'), status: 'cancelled' } }
    expect(await follow(CASES.chat)).toContainEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'tool-suggestions' },
    })
  })

  it('gives what a reply held before the point its decoder refuses, and that refusal as its end', async () => {
    const real = answer('chat-tool')
    real.results[0].response.body.provider = 'Somebody Else'
    held = { status: 200, body: real }
    expect(await follow(CASES.chat)).toEqual(failedWith('provider-not-pinned'))
  })

  it('may be asked again after a busy gateway, not after one that knows no such batch or another host', async () => {
    held = { status: 503, body: {} }
    expect(await follow(CASES.chat)).toEqual({ kind: 'unavailable', diagnostic: 'status-503' })
    held = { status: 404, body: {} }
    expect(await follow(CASES.chat)).toEqual(failedWith('job-not-found'))
    held = { status: 200, body: { status: 'thinking' } }
    expect(await follow(CASES.chat)).toEqual(failedWith('batch-status-unknown'))
    const before = server.requests.length
    expect(await follow(CASES.chat, handle({ poll: 'https://elsewhere.example/b' }))).toEqual(
      failedWith('job-address'),
    )
    expect(server.requests).toHaveLength(before)
  })
})

describe('a batch given up', () => {
  const cost = (job: JobHandle | null) =>
    transportOf(CASES.chat).lookupCost(
      CASES.chat.binding.supplier,
      { request: 'batch-1', job },
      signal(),
    )

  it('answers its cost at its own address once it ended, and is missed while it goes on or has none', async () => {
    held = { status: 200, body: answer('chat-tool') }
    expect(await cost(handle())).toEqual({
      kind: 'found',
      cost: [
        { state: 'known', lexeme: '0.00001825', unit: 'openrouter-credit', source: 'billable' },
      ],
      place: 'openrouter/Sail Research',
    })
    expect(server.requests.at(-1)?.path).toBe('/api/v1/batches/batch-1')
    held = { status: 200, body: { status: 'in_progress', usage: null } }
    expect(await cost(handle())).toEqual({ kind: 'missed' })
    held = { status: 404, body: {} }
    expect(await cost(handle())).toEqual({ kind: 'missed' })
    held = { status: 502, body: {} }
    expect(await cost(handle())).toEqual({ kind: 'unavailable', diagnostic: 'status-502' })
  })

  it('is looked up as any other request when it never became a job', async () => {
    held = { status: 200, body: { data: { total_cost: 0.5 } } }
    expect(await cost(null)).toMatchObject({ kind: 'found', cost: [{ lexeme: '0.5' }] })
    expect(server.requests.at(-1)?.path).toBe('/api/v1/generation?id=batch-1')
  })

  it.each([
    ['cancelJob', 'POST', '/api/v1/batches/batch-1/cancel', 'requested', 'unavailable'],
    ['dropJob', 'DELETE', '/api/v1/batches/batch-1', 'dropped', 'dropped'],
  ] as const)(
    '%s asks once with %s and says whether it was taken',
    async (name, method, path, done, gone) => {
      const { transport } = transportOf(CASES.chat)
      const ask = () => transport[name]?.(CASES.chat.binding.supplier, handle(), signal())
      expect(await ask()).toBe(done)
      expect([server.requests.at(-1)?.method, server.requests.at(-1)?.path]).toEqual([method, path])
      told = 403
      expect(await ask()).toBe('unavailable')
      told = 404
      expect(await ask()).toBe(gone)
    },
  )

  it('is asked to stop nowhere when its submission named no way', async () => {
    const { transport } = transportOf(CASES.chat)
    const supplier: Supplier = CASES.chat.binding.supplier
    expect(await transport.cancelJob?.(supplier, handle({ cancel: null }), signal())).toBe(
      'unsupported',
    )
  })
})
