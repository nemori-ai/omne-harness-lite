// @module-tag slow — starts an openssl child process and a real local HTTPS server
import {
  embeddingsOf,
  packVector,
  rankingOf,
  type EmbeddingModelRequest,
  type FixedModelRequest,
  type RerankModelRequest,
  type Supplier,
} from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  defineEmbeddingFamily,
  defineRerankFamily,
  type EmbeddingRecord,
  type RerankRecord,
} from '../src/family-kit/index.ts'
import {
  composeFamilies,
  recordAdoption,
  recordProvider,
  type PiModelRecordHead,
} from '../src/family-table.ts'
import type { PiFamilyBinding, PiTransportLimits } from '../src/index.ts'
import { createPiTransport } from '../src/transport.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type Certificate,
  type RequestHandler,
} from './support/https-server.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'
import { collect, countSends } from './support/transport.ts'

const EMBEDS = 'test-embeds'
const RANKS = 'test-ranks'
const headOf = (name: string) =>
  ({
    name,
    revision: '1',
    route: { provider: 'openrouter', model: name },
    status: 'current',
  }) as const
const EMBEDDING: EmbeddingRecord = {
  ...headOf('vendor/embed'),
  evidence: 'a test record',
  embedding: {
    input: ['text', 'image'],
    dimensions: ['2'],
    purposes: { query: 'search_query' },
    purposeField: 'input_type',
    forms: ['single'],
    space: 'one',
    maxItems: '9',
    maxItemTokens: '9',
    overlong: 'refused',
    media: { image: { mediaTypes: ['image/png'], maxBytes: 9 } },
  },
}
const RERANK: RerankRecord = {
  ...headOf('vendor/rerank'),
  evidence: 'a test record',
  rerank: {
    input: ['text'],
    query: ['text'],
    maxDocuments: '2000',
    maxDocumentTokens: '9',
    overlong: 'cut',
    scores: 'any',
  },
}
const supplierOf = (owner: string, record: PiModelRecordHead): Supplier => ({
  adoption: recordAdoption(owner, record),
  provider: recordProvider(record),
  model: record.route.model,
  credential: { layer: 'official' },
})
const commonOf = (owner: string, record: PiModelRecordHead) => ({
  profile: REQUEST.profile,
  suppliers: [supplierOf(owner, record)] as const,
  fallback: false,
  retryPolicy: REQUEST.retryPolicy,
  source: REQUEST.source,
})
const text = (said: string) => ({ kind: 'text', text: said }) as const
const picture = {
  kind: 'media',
  ref: {
    storage: 's',
    key: 'k',
    mediaType: 'image/png',
    bytes: '3',
    digest: `sha256:${'a'.repeat(64)}`,
  },
} as const
const EMBED = {
  kind: 'embedding',
  ...commonOf(EMBEDS, EMBEDDING),
  ask: { items: [[text('a'), picture], [text('b')]], purpose: 'query' },
} as unknown as EmbeddingModelRequest
const rank = (documents: number): RerankModelRequest =>
  ({
    kind: 'rerank',
    ...commonOf(RANKS, RERANK),
    ask: {
      query: [text('q')],
      documents: Array.from({ length: documents }, (_, at) => [text(`"${at}" `.repeat(40))]),
    },
  }) as unknown as RerankModelRequest
const WITH_VECTORS: PiTransportLimits = { ...LIMITS, maxVectorBytes: 1024 }
const replied =
  (body: unknown): RequestHandler =>
  res => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }

let certificate: Certificate
beforeAll(() => {
  certificate = createCertificate()
})
afterAll(() => certificate.dispose())

async function run(
  handler: RequestHandler,
  request: FixedModelRequest,
  limits: PiTransportLimits = WITH_VECTORS,
) {
  const server = await startHttpsServer(certificate, handler)
  const bodies = () => server.requests.map(request => Buffer.from(request.body).toString('utf8'))
  const paths = () => server.requests.map(request => request.path)
  const resources = network(server.ca)
  const sends = countSends(resources)
  const families = composeFamilies<PiFamilyBinding>([
    defineEmbeddingFamily({ owner: EMBEDS, endpoint: 'embeddings', records: [EMBEDDING] }),
    defineRerankFamily({ owner: RANKS, endpoint: 'rerank', records: [RERANK] }),
  ])
  const built = createPiTransport({
    now: () => Date.now(),
    network: resources.handle,
    families,
    routes: {
      openrouter: {
        endpoints: {
          embeddings: { url: new URL('/embeddings', server.url).href, endMarker: null },
          rerank: { url: new URL('/rerank', server.url).href, endMarker: null },
        },
        accounting: {
          place: 'openrouter',
          costUnit: 'openrouter-credit',
          generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
        },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits,
    media: async reference => ({
      ok: { mediaType: reference.mediaType, bytes: Buffer.from('abc'), measurement: null as never },
    }),
  })
  try {
    const supplier = request.suppliers[0]
    const prepared = await built.transport.prepare(request, supplier, { unaccepted: [] })
    if (!('ok' in prepared)) return { prepared, facts: [], bodies: bodies(), sends: sends() }
    const materialized = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in materialized))
      return { materialized, facts: [], bodies: bodies(), sends: sends() }
    if (!('start' in materialized.ok)) throw new Error('a reading binding is not live')
    const facts = await collect(materialized.ok.start(new AbortController().signal))
    return {
      facts,
      paths: paths(),
      bodies: bodies(),
      sends: sends(),
      receipt: materialized.ok.receipt,
    }
  } finally {
    await built.close()
    await resources.close()
    await server.close()
  }
}

const ended = (facts: readonly SentFact[]) => facts.at(-1)
const sealed = (facts: readonly SentFact[]) =>
  facts.flatMap(fact => (fact.kind === 'block-seal' ? [{ kind: 'sealed', block: fact.block }] : []))
const accountOf = (facts: readonly SentFact[]) =>
  facts.flatMap(fact => (fact.kind === 'account' ? [fact.value] : []))[0]
const FAILED = {
  kind: 'ended',
  termination: { kind: 'failed', fault: { cause: 'upstream-protocol' } },
}

describe('a call that reads items, through the transport', () => {
  it('embeds: one post with the picture in it, one block of vectors by the item, the tokens and the cost', async () => {
    const { facts, bodies, sends, paths } = await run(
      replied({
        data: [
          { index: 1, embedding: Buffer.from(Float32Array.from([0, 2]).buffer).toString('base64') },
          { index: 0, embedding: Buffer.from(Float32Array.from([3, 0]).buffer).toString('base64') },
        ],
        usage: { total_tokens: 7, cost: 0.0002 },
        provider: 'Up',
      }),
      EMBED,
    )
    expect([sends, paths]).toEqual([1, ['/embeddings']])
    expect(JSON.parse(bodies[0]!)).toMatchObject({
      model: 'vendor/embed',
      input_type: 'search_query',
    })
    expect(bodies[0]).toContain('data:image/png;base64,YWJj')
    expect(embeddingsOf(sealed(facts) as never)).toEqual({
      space: { name: 'one', dimensions: '2' },
      form: 'single',
      vectors: [packVector([1, 0]), packVector([0, 1])],
    })
    expect(accountOf(facts)).toMatchObject({
      usage: [{ name: 'input', state: 'known', lexeme: '7', unit: 'token' }],
      cost: [{ state: 'known', lexeme: '0.0002', unit: 'openrouter-credit' }],
      place: 'openrouter/Up',
    })
    expect(ended(facts)).toMatchObject({ termination: { kind: 'completed' } })
  })

  it('reranks a thousand documents a gateway gives all back, and counts searches as searches', async () => {
    const asked = rank(1000)
    const results = asked.ask.documents.map(([part], index) => ({
      index,
      relevance_score: index / 1000,
      document: part,
    }))
    const { facts } = await run(replied({ results, usage: { search_units: 1 } }), asked)
    const ranking = rankingOf(sealed(facts) as never)!
    expect(ranking).toHaveLength(1000)
    expect(ranking[0]).toEqual({ document: 999, score: 0.999 })
    expect(accountOf(facts)).toMatchObject({
      usage: [{ name: 'search', state: 'known', lexeme: '1', unit: 'search' }],
      cost: [{ state: 'unknown' }],
    })
  })

  it('gives nothing of an answer that leaves an item out, and does not ask again (MD-95)', async () => {
    const data = [{ index: 0, embedding: [1, 0] }]
    const { facts, sends } = await run(replied({ data }), EMBED)
    expect(sends).toBe(1)
    expect(sealed(facts)).toEqual([])
    expect(ended(facts)).toMatchObject(FAILED)
  })

  it('does not embed without a limit on what its vectors take', async () => {
    expect(await run(replied({}), EMBED, LIMITS)).toMatchObject({
      prepared: { failure: { kind: 'unsupported', field: 'limits.embedding' } },
      sends: 0,
    })
  })
})
