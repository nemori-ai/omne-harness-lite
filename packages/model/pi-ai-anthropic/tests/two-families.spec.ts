import { testExecutor } from './support/executor.ts'
// @module-tag slow — starts an openssl child process and a real local HTTPS server, and sends the
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelRequest, type SentFact } from '@omne-harness/model-contract/provider'
import {
  checkModelProviderConformance,
  type ConformanceSubject,
} from '@omne-harness/model-contract/conformance'
import {
  createScriptedConformanceSubject,
  type ScriptedPrincipal,
} from '@omne-harness/model-contract/testing'
import {
  composeFamilies,
  createNetworkResources,
  createPiTransport,
  type NetworkResources,
  type PiTransport,
  type PiTransportConfig,
} from '@omne-harness/pi-ai-transport'
import {
  fixtureDirectory,
  GATEWAY_END_MARKER,
  OPENROUTER_ACCOUNTING,
} from '@omne-harness/pi-ai-transport/testing'
import {
  createOpenAiFamily,
  OPENAI_RECORDS,
  openAiTokenizerResources,
} from '@omne-harness/pi-ai-openai'
import { ANTHROPIC_RECORDS } from '@omne-harness/pi-ai-anthropic'
import { CONFIG, FAMILY as ANTHROPIC_FAMILY, MARGIN_SOURCE } from './support/anthropic.ts'
import { FIXTURES_ROOT, RECORDS_DIRECTORY } from './support/fixture-files.ts'
import { createCertificate, startHttpsServer, type HttpsFixture } from './support/https-server.ts'

const OPENAI_FIXTURES = fileURLToPath(
  new URL('../node_modules/@omne-harness/pi-ai-openai/tests/fixtures/records/', import.meta.url),
)
const ANTHROPIC_FIXTURES = join(fileURLToPath(FIXTURES_ROOT), RECORDS_DIRECTORY)
const BEEPS = new Uint8Array(
  readFileSync(
    new URL(
      '../node_modules/@omne-harness/pi-ai-openai/tests/fixtures/media/three-beeps.mp3',
      import.meta.url,
    ),
  ),
)
const BEEPS_DIGEST = createHash('sha256').update(BEEPS).digest('hex')

const readMedia: NonNullable<PiTransportConfig['media']> = async reference =>
  reference.digest === BEEPS_DIGEST
    ? {
        ok: {
          mediaType: 'audio/mpeg',
          bytes: BEEPS,
          measurement: {
            reference,
            bytes: String(BEEPS.byteLength),
            mediaType: 'audio/mpeg',
            kind: 'voice',
            durationMs: '4100',
            sampleRate: '16000',
            channels: '1',
          },
        },
      }
    : { failure: { kind: 'material-unavailable' } }

const executor = await testExecutor([openAiTokenizerResources()])
const OPENAI_FAMILY = createOpenAiFamily({
  executor,
  tokenizer: openAiTokenizerResources(),
  limits: CONFIG.limits,
  margin: { percent: '10', source: MARGIN_SOURCE },
  reader: { tool: 'Files', command: 'open' },
})
const FAMILIES = composeFamilies([OPENAI_FAMILY, ANTHROPIC_FAMILY])

const PLACEHOLDER = 'placeholder-credential'
// A record goes out on the endpoint of its engine; a chat-completions record names no engine.
const PATHS = {
  'chat-completions': '/api/v1/chat/completions',
  responses: '/api/v1/responses',
  messages: '/api/v1/messages',
} as const

const LIMITS = {
  connectTimeoutMs: 5_000,
  maxErrorBodyBytes: 4_096,
  maxEventBytes: 1_048_576,
  json: {
    maxBytes: 1_048_576,
    maxDepth: 64,
    maxItems: 4_096,
    maxMembers: 1_024,
    maxStringLength: 1_048_576,
    maxNumberLength: 64,
  },
}

type RecordFixture = Readonly<{
  family: 'openai' | 'anthropic'
  path: string
  name: string
  model: string
  request: LlmModelRequest
  body: unknown
  stream: string
  facts: unknown
}>

function readFixture(
  family: RecordFixture['family'],
  root: string,
  record: Readonly<{
    name: string
    revision: string
    route: Readonly<{ model: string }>
    engine?: 'responses' | 'messages'
  }>,
): RecordFixture {
  const directory = join(root, fixtureDirectory(record))
  const parsed: unknown = JSON.parse(readFileSync(join(directory, 'request.json'), 'utf8'))
  const request = judgeModelRequest('llm', Reflect.get(Object(parsed), 'request'))
  if (!('ok' in request)) throw new Error(`${record.name}: ${JSON.stringify(request.failure)}`)
  return {
    family,
    path: PATHS[record.engine ?? 'chat-completions'],
    name: record.name,
    model: record.route.model,
    request: request.ok,
    body: Reflect.get(Object(parsed), 'body'),
    stream: readFileSync(join(directory, 'stream.sse'), 'utf8'),
    facts: JSON.parse(readFileSync(join(directory, 'facts.json'), 'utf8')),
  }
}

const FIXTURES: readonly RecordFixture[] = [
  ...OPENAI_RECORDS.map(record => readFixture('openai', OPENAI_FIXTURES, record)),
  ...ANTHROPIC_RECORDS.map(record => readFixture('anthropic', ANTHROPIC_FIXTURES, record)),
]

const certificate = createCertificate()
let server: HttpsFixture
beforeAll(async () => {
  const fixtures = new Map(FIXTURES.map(item => [item.model, item]))
  server = await startHttpsServer(certificate, (res, request) => {
    const model: unknown = Reflect.get(Object(JSON.parse(request.body)), 'model')
    const fixture = typeof model === 'string' ? fixtures.get(model) : undefined
    if (fixture === undefined || request.path !== fixture.path) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(fixture.stream)
  })
})
afterAll(async () => {
  await server.close()
  certificate.dispose()
})

type Built = Readonly<{
  transport: PiTransport
  network: NetworkResources
  sends(): number
}>

function buildTransport(): Built {
  const network = createNetworkResources({
    maxConnections: 2,
    idleConnectionTimeoutMs: 60_000,
    tls: { ca: certificate.cert },
  })
  let reads = 0
  // Every record fixture was recorded under the gateway's accounting, a direct one too.
  const route = {
    endpoints: {
      'chat-completions': {
        url: new URL(PATHS['chat-completions'], server.url).href,
        endMarker: GATEWAY_END_MARKER,
      },
      responses: { url: new URL(PATHS.responses, server.url).href, endMarker: GATEWAY_END_MARKER },
      messages: { url: new URL(PATHS.messages, server.url).href, endMarker: null },
    },
    accounting: OPENROUTER_ACCOUNTING,
    auth: { kind: 'bearer', item: 'apiKey' },
  } as const
  const transport = createPiTransport({
    now: () => Date.now(),
    network,
    families: FAMILIES,
    routes: { openrouter: route, openai: route },
    credential: {
      read: () => {
        reads += 1
        return new Map([['apiKey', PLACEHOLDER]])
      },
    },
    limits: LIMITS,
    media: readMedia,
  })
  return { transport, network, sends: () => reads }
}

async function send(built: Built, request: LlmModelRequest): Promise<readonly SentFact[]> {
  const prepared = await built.transport.transport.prepare(request, request.suppliers[0], {
    unaccepted: [],
  })
  if (!('ok' in prepared)) throw new Error(`prepare: ${JSON.stringify(prepared.failure)}`)
  try {
    const materialized = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in materialized))
      throw new Error(`materialize: ${JSON.stringify(materialized.failure)}`)
    const chat = materialized.ok
    if (!('start' in chat)) throw new Error('materialize: a live binding')
    try {
      const facts: SentFact[] = []
      for await (const fact of chat.start(new AbortController().signal)) facts.push(fact)
      return facts
    } finally {
      await chat.close()
    }
  } finally {
    await prepared.ok.close()
  }
}

describe('the record fixtures of both families through one composed transport', () => {
  it('covers every record of both families', () => {
    expect(FIXTURES.filter(item => item.family === 'openai')).toHaveLength(OPENAI_RECORDS.length)
    expect(FIXTURES.filter(item => item.family === 'anthropic')).toHaveLength(
      ANTHROPIC_RECORDS.length,
    )
  })

  it.each(FIXTURES.map(item => [item.name, item] as const))(
    '%s: the sent body and the facts equal the fixture',
    async (_name, fixture) => {
      const built = buildTransport()
      try {
        const before = server.requests.length
        const facts = await send(built, fixture.request)
        expect(JSON.parse(JSON.stringify(facts))).toEqual([
          { kind: 'response', request: null },
          ...(fixture.facts as readonly unknown[]),
        ])
        expect(facts.filter(fact => fact.kind === 'ended')).toHaveLength(1)
        expect(built.sends()).toBe(1)
        const received = server.requests.slice(before)
        expect(received).toHaveLength(1)
        expect(JSON.parse(received[0]?.body ?? 'null')).toEqual(fixture.body)
      } finally {
        await built.transport.close()
        await built.network.close()
      }
    },
  )
})

const TRANSPORT_OBLIGATIONS = [
  'transport-sends-only-at-start',
  'repeated-transport-step-sends-nothing',
  'materialization-receipt-matches-request',
  'fact-stream-ends-once',
  'interruption-is-confirmed',
  'transport-close-is-idempotent',
] as const

const CONFORMANCE_FIXTURES = [
  FIXTURES.find(item => item.family === 'openai'),
  FIXTURES.find(item => item.family === 'anthropic'),
].filter(item => item !== undefined)

describe('the transport group of the conformance suite against the composed transport', () => {
  it.each(CONFORMANCE_FIXTURES.map(item => [item.name, item] as const))(
    '%s: every transport obligation passes',
    async (_name, fixture) => {
      const before = server.requests.length
      const counters: (() => number)[] = []
      function subject(): ConformanceSubject<ScriptedPrincipal> {
        const scripted = createScriptedConformanceSubject()
        const built = buildTransport()
        counters.push(built.sends)
        return {
          ...scripted,
          transport: {
            transport: built.transport.transport,
            sends: built.sends,
            request: fixture.request,
            supplier: fixture.request.suppliers[0],
          },
          async dispose() {
            await scripted.dispose?.()
            await built.transport.close()
            await built.network.close()
          },
        }
      }
      const report = await checkModelProviderConformance({ subject, waitMs: 5_000 })
      const results = TRANSPORT_OBLIGATIONS.map(name => {
        const result = report.results.find(entry => entry.obligation === name)
        return { obligation: name, status: result?.status, detail: result?.detail }
      })
      expect(results).toEqual(
        TRANSPORT_OBLIGATIONS.map(obligation => ({ obligation, status: 'pass', detail: '' })),
      )
      const counted = counters.reduce((total, sends) => total + sends(), 0)
      expect(counted).toBeGreaterThan(0)
      await expect.poll(() => server.requests.length - before).toBe(counted)
    },
  )
})
