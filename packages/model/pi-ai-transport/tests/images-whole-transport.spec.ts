import type { GenerationModelRequest, Supplier } from '@omne-harness/model-contract'
import type { SentFact } from '@omne-harness/model-contract/provider'
// @module-tag slow — starts an openssl child process and a real local HTTPS server
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { defineGenerationFamily, type GenerationRecord } from '../src/family-kit/index.ts'
import { composeFamilies, recordAdoption, recordProvider } from '../src/family-table.ts'
import { createPiTransport } from '../src/transport.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type Certificate,
  type RequestHandler,
} from './support/https-server.ts'
import { LIMITS, REQUEST } from './support/test-family.ts'
import { collect } from './support/transport.ts'

const OWNER = 'test-generation'
const RECORD: GenerationRecord = {
  name: 'bytedance-seed/seedream-5-5',
  revision: '1',
  route: { provider: 'openrouter', model: 'bytedance-seed/seedream-5-5' },
  status: 'current',
  generation: {
    output: 'image',
    maxProducts: '1',
    parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
    wire: { prompt: { field: 'prompt' } },
    framing: 'whole',
  },
  profile: { evidence: 'a test record' },
}
const VIDEO: GenerationRecord = {
  name: 'bytedance/seedance-2.5',
  revision: '1',
  route: { provider: 'openrouter', model: 'bytedance/seedance-2.5' },
  status: 'current',
  generation: {
    output: 'video',
    maxProducts: '1',
    parameters: [{ name: 'prompt', required: true, value: { kind: 'text', maxLength: '2000' } }],
    wire: { prompt: { field: 'prompt' } },
  },
  profile: { evidence: 'a test record' },
}
const supplierOf = (record: GenerationRecord, owner: string): Supplier => ({
  adoption: recordAdoption(owner, record),
  provider: recordProvider(record),
  model: record.route.model,
  credential: { layer: 'official' },
})
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
// The whole answer of probe S2 (2026-12-05), its 2 MB image swapped for the pixel above.
const WHOLE = {
  created: 1796443883,
  data: [{ b64_json: PNG.toString('base64'), media_type: 'image/png' }],
  usage: { prompt_tokens: 16, completion_tokens: 4096, total_tokens: 4112, cost: 0.02 },
}

let certificate: Certificate
beforeAll(() => {
  certificate = createCertificate()
})
afterAll(() => certificate.dispose())

async function run(record: GenerationRecord, owner: string, handler: RequestHandler) {
  const server = await startHttpsServer(certificate, handler)
  const resources = network(server.ca)
  const endpoint = record === VIDEO ? 'videos' : 'images'
  const families = composeFamilies([defineGenerationFamily({ owner, endpoint, records: [record] })])
  const built = createPiTransport({
    network: resources.handle,
    families,
    routes: {
      openrouter: {
        endpoints: {
          [endpoint]: { url: new URL(`/${endpoint}`, server.url).href, endMarker: null },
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
    limits: { ...LIMITS, maxProductBytes: 4_194_304 },
  })
  const supplier = supplierOf(record, owner)
  const request: GenerationModelRequest = {
    kind: 'generation',
    profile: REQUEST.profile,
    suppliers: [supplier],
    fallback: false,
    retryPolicy: REQUEST.retryPolicy,
    parameters: [{ name: 'prompt', value: 'a red bicycle' }],
    deadline: '2026-12-06T04:00:00.000Z',
    source: REQUEST.source,
  }
  try {
    const prepared = await built.transport.prepare(request, supplier, { resent: [] })
    if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared))
    const materialized = await prepared.ok.materialize(new AbortController().signal)
    if (!('ok' in materialized) || !('start' in materialized.ok))
      throw new Error(JSON.stringify(materialized))
    const facts = await collect(materialized.ok.start(new AbortController().signal))
    return { facts, requests: server.requests }
  } finally {
    await built.close()
    await resources.close()
    await server.close()
  }
}

const kinds = (facts: readonly SentFact[]) => facts.map(fact => fact.kind)

describe('a generation whose model answers whole', () => {
  it('asks without a stream, for JSON, and reads the one body into its product and account', async () => {
    const { facts, requests } = await run(RECORD, OWNER, res => {
      res.writeHead(200, { 'content-type': 'application/json', 'x-generation-id': 'gen-img-1' })
      res.end(JSON.stringify(WHOLE))
    })
    expect(requests.map(request => JSON.parse(Buffer.from(request.body).toString()))).toEqual([
      { model: 'bytedance-seed/seedream-5-5', prompt: 'a red bicycle' },
    ])
    expect(requests[0]?.headers.accept).toBe('application/json')
    expect(kinds(facts)).toEqual(['response', 'product', 'account', 'ended'])
    expect(facts.find(fact => fact.kind === 'account')).toMatchObject({
      value: { cost: [{ state: 'known', lexeme: '0.02', unit: 'openrouter-credit' }] },
    })
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'stop' },
    })
  })

  it('submits a video to the interface as routed, and reads an answer led by blank keep-alive lines', async () => {
    let poll = ''
    const { facts, requests } = await run(VIDEO, 'test-videos', (res, req) => {
      poll = `https://${req.headers.host}/videos/gen-vid-1`
      res.writeHead(202, { 'content-type': 'application/json' })
      res.end(`\n\n         \n\n${JSON.stringify({ id: 'gen-vid-1', polling_url: poll })}`)
    })
    expect(facts.find(fact => fact.kind === 'submitted')).toEqual({
      kind: 'submitted',
      job: { id: 'gen-vid-1', poll, result: null, cancel: null },
    })
    expect(requests.map(request => request.path)).toEqual(['/videos'])
  })
})
