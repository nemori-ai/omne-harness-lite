// @module-tag slow — starts an openssl child process and talks to a real local HTTPS server.
import type { JobAnswer, JobHandle, SentFact } from '@omne-harness/model-contract/provider'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cancelJob, followJob, type JobRoute } from '../src/job-follow.ts'
import type { NetworkInternals } from '../src/network.ts'
import { network } from './support/exchange.ts'
import {
  createCertificate,
  startHttpsServer,
  type Certificate,
  type HttpsFixture,
} from './support/https-server.ts'
import { readAll } from './support/read-all.ts'

const JOB = 'gen-vid-1796206313-xxeeDLVtOw6vbd3QZMOu'
const POLL = `/api/v1/videos/${JOB}`
const CONTENT_PATH = `${POLL}/content`
const CONTENT = `${CONTENT_PATH}?index=0`
const BYTES = Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112])
const ENDED = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }

type Reply = Readonly<{
  status: number
  body?: string | Uint8Array
  headers?: Readonly<Record<string, string>>
}>

const NOT_FOUND: Reply = { status: 404, body: JSON.stringify({ error: 'not found' }) }
const replies = new Map<string, Reply>()
let certificate: Certificate
let server: HttpsFixture
let resources: NetworkInternals
let mark = 0

beforeAll(async () => {
  certificate = createCertificate()
  server = await startHttpsServer(certificate, (res, request) => {
    const reply = replies.get(`${request.method} ${request.path}`) ?? NOT_FOUND
    res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers })
    res.end(reply.body ?? '')
  })
  resources = network(server.ca)
})

beforeEach(() => {
  replies.clear()
  mark = server.requests.length
})

afterAll(async () => {
  await resources.close()
  await server.close()
  certificate.dispose()
})

const on = (method: 'GET' | 'PUT', path: string, reply: Reply): void => {
  replies.set(`${method} ${path}`, reply)
}
const seen = () => server.requests.slice(mark)
const local = (path: string) => `https://127.0.0.1:${server.url.port}${path}`

const accountOf = (cost: number | null): readonly SentFact[] => [
  {
    kind: 'account',
    event: 'usage',
    value: {
      usage: [],
      cost:
        cost === null
          ? [{ state: 'unknown', unit: 'usd', source: 'billable' }]
          : [{ state: 'known', lexeme: String(cost), unit: 'usd', source: 'billable' }],
      trimmed: { state: 'unknown', unit: 'billable' },
      place: 'openrouter',
      duration: { state: 'unknown' },
      revision: '1',
    },
  },
]

const route = (over: Partial<JobRoute> = {}): JobRoute => ({
  submission: new URL('/api/v1/videos', server.url),
  authorization: 'Bearer test-key',
  productHosts: [],
  output: 'video',
  unitsHeader: null,
  timeoutMs: 5000,
  maxBodyBytes: 65_536,
  maxProductBytes: 1_048_576,
  prices: null,
  account: (_units, cost) => accountOf(cost),
  ...over,
})

const handle = (over: Partial<JobHandle> = {}): JobHandle => ({
  id: JOB,
  poll: local(POLL),
  result: null,
  cancel: null,
  ...over,
})

const follow = (over: Partial<JobRoute> = {}, job: JobHandle = handle()) =>
  followJob(resources, route(over), job, new AbortController().signal)

async function facts(answer: JobAnswer<SentFact>): Promise<readonly unknown[]> {
  if (answer.kind !== 'finished') throw new Error(`not finished: ${JSON.stringify(answer)}`)
  const out: unknown[] = []
  for await (const fact of answer.facts)
    out.push(fact.kind === 'product' ? { ...fact, bytes: await readAll(fact.bytes) } : fact)
  return out
}

describe('following a videos job', () => {
  it('answers running while the job is pending or generating', async () => {
    for (const status of ['pending', 'queued_at_provider', 'in_progress', 'generating']) {
      on('GET', POLL, { status: 200, body: JSON.stringify({ status }) })
      expect(await follow()).toEqual({ kind: 'running' })
    }
    expect(seen().every(request => request.headers.authorization === 'Bearer test-key')).toBe(true)
  })

  it('takes the product named in the finished answer itself, with the credential, and reports the cost it gave', async () => {
    on('GET', POLL, {
      status: 200,
      body: JSON.stringify({
        status: 'completed',
        unsigned_urls: [local(CONTENT)],
        urls: [local('/api/v1/videos/media/token')],
        usage: { cost: 0.12, is_byok: false },
      }),
    })
    on('GET', CONTENT, { status: 200, body: BYTES, headers: { 'content-type': 'video/mp4' } })
    expect(await facts(await follow())).toEqual([
      { kind: 'product', index: '0', output: 'video', mediaType: 'video/mp4', bytes: BYTES },
      ...accountOf(0.12),
      ENDED,
    ])
    expect(seen().map(request => `${request.method} ${request.path}`)).toEqual([
      `GET ${POLL}`,
      `GET ${CONTENT}`,
    ])
  })

  it('keeps nothing once the facts are read, and nothing of a product over the limit', async () => {
    const finished = {
      status: 200,
      body: JSON.stringify({ status: 'completed', unsigned_urls: [local(CONTENT)] }),
    }
    on('GET', POLL, finished)
    on('GET', CONTENT, { status: 200, body: BYTES, headers: { 'content-type': 'video/mp4' } })
    const answer = await follow()
    expect(resources.inFlight.size).toBe(1)
    await facts(answer)
    expect(resources.inFlight.size).toBe(0)
    expect(await facts(await follow({ maxProductBytes: 4 }))).toEqual([
      {
        kind: 'ended',
        termination: {
          kind: 'failed',
          fault: {
            cause: 'output-unavailable',
            diagnostic: 'product-too-large',
            upstreamStatus: null,
            made: true,
          },
        },
      },
    ])
    expect(resources.inFlight.size).toBe(0)
  })

  it('ends failed with what the upstream said of the job, cleaned to one safe line; with the bare code when it said nothing', async () => {
    const failedWith = (diagnostic: string) => [
      {
        kind: 'ended',
        termination: {
          kind: 'failed',
          fault: { cause: 'output-unavailable', diagnostic, upstreamStatus: null },
        },
      },
    ]
    on('GET', POLL, {
      status: 200,
      body: JSON.stringify({
        status: 'failed',
        error: 'The prompt was refused by the content policy,\nsee https://example.test/policy',
      }),
    })
    expect(await facts(await follow())).toEqual(
      failedWith('job-failed: The prompt was refused by the content policy, see <url>'),
    )
    on('GET', POLL, { status: 200, body: JSON.stringify({ status: 'expired' }) })
    expect(await facts(await follow())).toEqual(failedWith('job-failed'))
  })

  it('answers that it cannot cancel: the handle has no cancel address', async () => {
    expect(await cancelJob(resources, route(), handle(), new AbortController().signal)).toBe(
      'unsupported',
    )
    expect(seen()).toEqual([])
  })
})
