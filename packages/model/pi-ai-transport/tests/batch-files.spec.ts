// @module-tag slow — starts an openssl child process and a real local HTTPS server
import { readFileSync } from 'node:fs'
import type { JobHandle, SentFact } from '@omne-harness/model-contract/provider'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { NetworkInternals } from '../src/network.ts'
import { bindResponses } from '../src/responses/index.ts'
import { createPiTransport } from '../src/transport.ts'
import {
  LIMITS as ENGINE_LIMITS,
  engineProbe,
  fixedRequest,
  supplierOf,
  testMeter,
} from './support/chat-record.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type CapturedRequest,
  type Certificate,
  type HttpsFixture,
} from './support/https-server.ts'
import { responsesRecord } from './support/responses-record.ts'
import { LIMITS } from './support/test-family.ts'
import { collect } from './support/transport.ts'

/** What the provider itself answered on 2026-12-22: the result file of a finished batch, and a cancelled batch. */
const recorded = (name: string) =>
  readFileSync(new URL(`./fixtures/batches/${name}`, import.meta.url), 'utf8')

const record = responsesRecord({
  serving: null,
  price: {
    unit: 'usd',
    tiers: [
      { fromPrompt: '0', input: '0.001', cacheRead: '0.0001', cacheWrite: '0', output: '0.01' },
    ],
    evidence: 'a test price',
  },
})
const supplier = supplierOf(record)
const request = fixedRequest(record as never, {})
const binding = bindResponses({
  record,
  supplier,
  meter: testMeter(record, engineProbe()),
  limits: ENGINE_LIMITS,
  release: async () => {},
})

type Answer = Readonly<{ status: number; body: string }>
const ok = (body: unknown): Answer => ({ status: 200, body: JSON.stringify(body) })
const BATCH = '/v1/batches/batch_1'
let certificate: Certificate
let server: HttpsFixture
let resources: NetworkInternals
let answers = new Map<string, Answer>()
let arrived = (_path: string): void => {}

beforeAll(async () => {
  certificate = createCertificate()
  server = await startHttpsServer(certificate, (res, { method, path }) => {
    arrived(String(path))
    const found = answers.get(`${String(method)} ${String(path)}`)
    const { status, body } = found ?? { status: 404, body: '{}' }
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(body)
  })
  resources = network(server.ca)
})
beforeEach(() => {
  arrived = () => {}
  answers = new Map([
    ['POST /v1/files', ok({ id: 'file-in' })],
    ['POST /v1/batches', ok({ id: 'batch_1', status: 'validating' })],
  ])
})
afterAll(async () => {
  await resources.close()
  await server.close()
  certificate.dispose()
})

const signal = () => new AbortController().signal
const own = (path: string) => new URL(path, server.url).href
const handle = (): JobHandle => ({
  id: 'batch_1',
  poll: own(BATCH),
  result: null,
  cancel: own(`${BATCH}/cancel`),
})
const pi = () =>
  createPiTransport({
    now: () => Date.now(),
    network: resources.handle,
    families: { acquire: async () => ({ ok: binding }) },
    routes: {
      [supplier.provider]: {
        endpoints: { responses: { url: own('/v1/responses'), endMarker: null } },
        accounting: { place: 'openai', costUnit: 'usd' },
        auth: { kind: 'bearer', item: 'apiKey' },
        batches: {
          url: own('/v1/batches'),
          files: own('/v1/files'),
          paths: { responses: '/v1/responses' },
          cancels: true,
          priceRatio: '0.5',
        },
      },
    },
    credential: { read: () => new Map([['apiKey', 'test-secret']]) },
    limits: { ...LIMITS, json: { ...LIMITS.json, maxBytes: 65_536, maxStringLength: 65_536 } },
  })

async function send(stop = signal()): Promise<readonly SentFact[]> {
  const { transport } = pi()
  const prepared = await transport.prepare(request, supplier, { unaccepted: [], batch: true })
  if (!('ok' in prepared)) throw new Error(JSON.stringify(prepared.failure))
  const made = await prepared.ok.materialize(signal())
  if (!('ok' in made) || !('start' in made.ok)) throw new Error('not materialized')
  const facts = await collect(made.ok.start(stop))
  await prepared.ok.close()
  return facts
}
const formOf = ({ headers, body }: CapturedRequest) =>
  new Response(Buffer.from(body), {
    headers: { 'content-type': String(headers['content-type']) },
  }).formData()
const asked = (from: number) =>
  server.requests.slice(from).map(({ method, path }) => `${String(method)} ${String(path)}`)

describe('a batch whose provider takes its request as a file', () => {
  it('puts the one request in a file that expires, then submits a batch that names it, its result kept an hour', async () => {
    const from = server.requests.length
    expect((await send()).at(-1)).toEqual({ kind: 'submitted', job: handle() })
    expect(asked(from)).toEqual(['POST /v1/files', 'POST /v1/batches'])
    const [put, submitted] = server.requests.slice(from)
    if (put === undefined || submitted === undefined) throw new Error('nothing was sent')
    expect(put.headers.authorization).toBe('Bearer test-secret')
    const form = await formOf(put)
    expect([...form.keys()].sort()).toEqual([
      'expires_after[anchor]',
      'expires_after[seconds]',
      'file',
      'purpose',
    ])
    expect([form.get('purpose'), form.get('expires_after[seconds]')]).toEqual(['batch', '172800'])
    const line = JSON.parse(await (form.get('file') as File).text())
    expect(line).toMatchObject({
      custom_id: 'one',
      method: 'POST',
      url: '/v1/responses',
      body: { model: record.route.model, input: expect.any(Array) },
    })
    expect(line.body).not.toHaveProperty('stream')
    expect(JSON.parse(Buffer.from(submitted.body).toString('utf8'))).toEqual({
      input_file_id: 'file-in',
      endpoint: '/v1/responses',
      completion_window: '24h',
      output_expires_after: { anchor: 'created_at', seconds: 3600 },
    })
  })

  it('is interrupted, not failed, when it is stopped while its file is put', async () => {
    const stop = new AbortController()
    arrived = () => stop.abort()
    const from = server.requests.length
    expect((await send(stop.signal)).at(-1)).toMatchObject({
      kind: 'ended',
      termination: { kind: 'interrupted' },
    })
    expect(asked(from)).toEqual(['POST /v1/files'])
  })

  it.each([
    [
      { status: 400, body: '{"error":{"message":"bad line"}}' },
      'input-rejected',
      'batch-file: bad line',
    ],
    [{ status: 503, body: '{}' }, 'upstream-unavailable', 'batch-file'],
    [{ status: 200, body: '{}' }, 'upstream-protocol', 'batch-file-without-id'],
    [{ status: 200, body: 'no json' }, 'upstream-protocol', 'batch-file-without-id'],
  ])('submits nothing when the file is answered %j', async (answer, cause, diagnostic) => {
    answers.set('POST /v1/files', answer)
    const from = server.requests.length
    expect((await send()).at(-1)).toMatchObject({
      kind: 'ended',
      termination: { kind: 'failed', fault: { cause, diagnostic } },
    })
    expect(asked(from)).toEqual(['POST /v1/files'])
  })
})

async function follow(batch: object) {
  answers.set(`GET ${BATCH}`, ok(batch))
  const said = await pi().transport.follow?.(request, supplier, handle(), signal())
  if (said === undefined) throw new Error('the transport follows no job')
  return said.kind === 'finished' ? collect(said.facts) : said
}

describe('what comes back of it', () => {
  it('is read from the result file, its cost estimated at what a batch costs of the listed price', async () => {
    answers.set('GET /v1/files/file-out/content', {
      status: 200,
      body: recorded('direct-answer.jsonl'),
    })
    const facts = await follow({
      status: 'completed',
      output_file_id: 'file-out',
      error_file_id: null,
    })
    if (!Array.isArray(facts)) throw new Error(JSON.stringify(facts))
    expect(
      facts.flatMap(fact =>
        fact.kind === 'block-seal' && fact.block.kind === 'text' ? [fact.block.text] : [],
      ),
    ).toEqual(['Paris.'])
    // 16 tokens read at 0.001 and 6 written at 0.01, halved.
    expect(facts.flatMap(fact => (fact.kind === 'account' ? fact.value.cost : []))).toEqual([
      { state: 'provisional', lexeme: '0.038', unit: 'usd', source: 'billable' },
    ])
    expect(facts.at(-1)).toEqual({
      kind: 'ended',
      termination: { kind: 'completed', reason: 'stop' },
    })
  })

  it('is interrupted for a cancelled batch, though its error file holds a line for the request', async () => {
    const batch = JSON.parse(recorded('direct-cancelled.json'))
    answers.set(`GET /v1/files/${batch.error_file_id}/content`, {
      status: 200,
      body: recorded('direct-cancelled.jsonl'),
    })
    expect(await follow(batch)).toEqual([
      { kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } },
    ])
  })

  it('fails with the words of the batch or of its request, and is asked again when the file cannot be read now', async () => {
    const errors = { data: [{ message: 'no such model' }] }
    expect(await follow({ status: 'failed', errors })).toMatchObject([
      { termination: { fault: { diagnostic: 'batch-failed: no such model' } } },
    ])
    answers.set('GET /v1/files/file-err/content', {
      status: 200,
      body: '{"custom_id":"one","response":null,"error":{"message":"expired unread"}}\n',
    })
    expect(await follow({ status: 'expired', error_file_id: 'file-err' })).toMatchObject([
      { termination: { fault: { diagnostic: 'batch-request-failed: expired unread' } } },
    ])
    expect(await follow({ status: 'completed', output_file_id: 'file-gone' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'batch-result-file',
    })
  })
})

describe('a finished one', () => {
  const batch = { input_file_id: 'file-in', output_file_id: 'file-out', error_file_id: null }

  it('is dropped by removing the files on both sides, one already gone counting as removed', async () => {
    answers.set(`GET ${BATCH}`, ok({ status: 'completed', ...batch }))
    answers.set('DELETE /v1/files/file-in', ok({}))
    const from = server.requests.length
    expect(await pi().transport.dropJob?.(supplier, handle(), signal())).toBe('dropped')
    expect(asked(from)).toEqual([
      `GET ${BATCH}`,
      'DELETE /v1/files/file-in',
      'DELETE /v1/files/file-out',
    ])
    answers.set(`GET ${BATCH}`, ok({ status: 'failed', ...batch, error_file_id: 'file-err' }))
    expect(await pi().transport.dropJob?.(supplier, handle(), signal())).toBe('dropped')
    expect(asked(from).at(-1)).toBe('DELETE /v1/files/file-err')
    answers.set('DELETE /v1/files/file-in', { status: 500, body: '{}' })
    expect(await pi().transport.dropJob?.(supplier, handle(), signal())).toBe('unavailable')
  })

  it('cost nothing when it used nothing; otherwise the provider never says, and while it runs it is asked again', async () => {
    const cost = async (state: object) => {
      answers.set(`GET ${BATCH}`, ok(state))
      return pi().lookupCost(supplier, { request: 'batch_1', job: handle() }, signal())
    }
    expect(await cost(JSON.parse(recorded('direct-cancelled.json')))).toEqual({
      kind: 'found',
      cost: [{ state: 'known', lexeme: '0', unit: 'usd', source: 'billable' }],
      place: 'openai',
    })
    expect(await cost({ status: 'completed', usage: { total_tokens: 22 } })).toEqual({
      kind: 'unsupported',
    })
    expect(await cost({ status: 'in_progress', usage: { total_tokens: 0 } })).toEqual({
      kind: 'missed',
    })
  })
})
