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

const REQUEST = '01a2363b-9a82-7cc3-85ba-f66817b07eb6'
const BASE = `/fal-ai/flux/requests/${REQUEST}`
const STATUS = `${BASE}/status`
const CANCEL = `${BASE}/cancel`
const PRODUCT = '/files/a1b2c3.png'
const BYTES = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])
const UNIT = 'megapixel'
const ENDED = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }

type Reply = Readonly<{
  status: number
  body?: string | Uint8Array
  headers?: Readonly<Record<string, string>>
}>

const NOT_FOUND: Reply = { status: 404, body: JSON.stringify({ detail: 'Not Found' }) }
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
const paths = () => seen().map(request => `${request.method} ${request.path}`)
const local = (path: string, host = '127.0.0.1') => `https://${host}:${server.url.port}${path}`

const accountOf = (units: string | null): readonly SentFact[] => [
  {
    kind: 'account',
    event: 'usage',
    value: {
      usage: [
        units === null
          ? { name: 'billable', state: 'unknown', unit: UNIT }
          : { name: 'billable', state: 'known', lexeme: units, unit: UNIT },
      ],
      cost: [],
      trimmed: { state: 'unknown', unit: UNIT },
      place: 'fal',
      duration: { state: 'unknown' },
      revision: '1',
    },
  },
]

const route = (over: Partial<JobRoute> = {}): JobRoute => ({
  submission: new URL('/fal-ai/flux/schnell', server.url),
  authorization: 'Key test-key',
  productHosts: ['127.0.0.1'],
  output: 'image',
  unitsHeader: 'x-fal-billable-units',
  timeoutMs: 5000,
  maxBodyBytes: 65_536,
  maxProductBytes: 1_048_576,
  prices: null,
  account: accountOf,
  ...over,
})

const handle = (over: Partial<JobHandle> = {}): JobHandle => ({
  id: REQUEST,
  poll: local(STATUS),
  result: local(BASE),
  cancel: local(CANCEL),
  ...over,
})

const follow = (over: Partial<JobRoute> = {}, job: JobHandle = handle()) =>
  followJob(resources, route(over), job, new AbortController().signal)

const stop = (job: JobHandle = handle(), signal: AbortSignal = new AbortController().signal) =>
  cancelJob(resources, route(), job, signal)

async function facts(answer: JobAnswer<SentFact>): Promise<readonly unknown[]> {
  if (answer.kind !== 'finished') throw new Error(`not finished: ${JSON.stringify(answer)}`)
  const out: unknown[] = []
  for await (const fact of answer.facts)
    out.push(fact.kind === 'product' ? { ...fact, bytes: await readAll(fact.bytes) } : fact)
  return out
}

const failure = (cause: string, diagnostic: string, upstreamStatus: string | null, more = {}) => [
  {
    kind: 'ended',
    termination: { kind: 'failed', fault: { cause, diagnostic, upstreamStatus, ...more } },
  },
]
const lostProduct = (diagnostic: string, status: string | null) =>
  failure('output-unavailable', diagnostic, status, { made: true })

const completed = (result: Reply): void => {
  on('GET', STATUS, { status: 200, body: JSON.stringify({ status: 'COMPLETED' }) })
  on('GET', BASE, result)
}

const images = (url: string): string =>
  JSON.stringify({
    images: [{ url, content_type: 'image/png', width: 1024, height: 1024 }],
    seed: 7,
    has_nsfw_concepts: [false],
  })

describe('following a queued job', () => {
  it('asks the status address with the credential only, and answers running while the job is queued or in progress', async () => {
    on('GET', STATUS, {
      status: 202,
      body: JSON.stringify({ status: 'IN_QUEUE', queue_position: 2 }),
    })
    expect(await follow()).toEqual({ kind: 'running' })
    const [asked] = seen()
    expect(asked?.method).toBe('GET')
    expect(asked?.path).toBe(STATUS)
    expect(asked?.headers.authorization).toBe('Key test-key')
    expect(asked?.headers.accept).toBe('application/json')
    expect(asked?.body.byteLength).toBe(0)
    on('GET', STATUS, { status: 202, body: JSON.stringify({ status: 'IN_PROGRESS' }) })
    expect(await follow()).toEqual({ kind: 'running' })
    expect(paths()).toEqual([`GET ${STATUS}`, `GET ${STATUS}`])
  })

  it('takes the products of a finished job, from the submission host with the credential and from a named host without it, then reports the units it billed', async () => {
    completed({
      status: 200,
      body: images(local(PRODUCT)),
      headers: { 'x-fal-billable-units': '1.05' },
    })
    on('GET', PRODUCT, { status: 200, body: BYTES, headers: { 'content-type': 'image/png' } })
    expect(await facts(await follow())).toEqual([
      { kind: 'product', index: '0', output: 'image', mediaType: 'image/png', bytes: BYTES },
      ...accountOf('1.05'),
      ENDED,
    ])
    expect(paths()).toEqual([`GET ${STATUS}`, `GET ${BASE}`, `GET ${PRODUCT}`])
    const [, taken, product] = seen()
    expect(taken?.headers.authorization).toBe('Key test-key')
    expect(product?.headers.authorization).toBe('Key test-key')
    completed({ status: 200, body: images(local(PRODUCT, 'localhost')) })
    on('GET', PRODUCT, { status: 200, body: BYTES, headers: { 'content-type': 'image/png' } })
    expect(await facts(await follow({ productHosts: ['localhost'] }))).toHaveLength(3)
    expect(seen().at(-1)?.headers.authorization).toBeUndefined()
    completed({ status: 200, body: images(local(PRODUCT)) })
    expect(await facts(await follow())).toEqual([
      { kind: 'product', index: '0', output: 'image', mediaType: 'image/png', bytes: BYTES },
      ...accountOf(null),
      ENDED,
    ])
    expect(await facts(await follow({ unitsHeader: null }))).toContainEqual(accountOf(null)[0])
  })

  it('asks the price list once when the job billed units and reported no cost, and hands the one price it gives to the account', async () => {
    const PRICES = '/v1/models/pricing'
    const priced: unknown[] = []
    const listed = new URL(local(PRICES))
    listed.searchParams.set('endpoint_id', 'fal-ai/flux/schnell')
    const withPrice = (over: Partial<JobRoute> = {}) =>
      follow({
        prices: listed,
        account: (units, cost, price) => {
          priced.push(price)
          return accountOf(units)
        },
        ...over,
      })
    const answer = (prices: unknown[]) =>
      on('GET', `${PRICES}?endpoint_id=fal-ai%2Fflux%2Fschnell`, {
        status: 200,
        body: JSON.stringify({ prices, next_cursor: null, has_more: false }),
      })
    const one = {
      endpoint_id: 'fal-ai/flux/schnell',
      unit_price: 0.003,
      unit: UNIT,
      currency: 'USD',
    }
    const finished = (
      headers: Readonly<Record<string, string>> = { 'x-fal-billable-units': '1.05' },
    ) => {
      completed({ status: 200, body: images(local(PRODUCT)), headers })
      on('GET', PRODUCT, { status: 200, body: BYTES, headers: { 'content-type': 'image/png' } })
    }
    finished()
    answer([one])
    await facts(await withPrice())
    expect(priced).toEqual([{ lexeme: '0.003', unit: UNIT, currency: 'USD' }])
    expect(seen().at(-1)?.headers.authorization).toBe('Key test-key')
    for (const prices of [[], [one, one], [{ ...one, unit_price: 'free' }]]) {
      finished()
      answer(prices)
      await facts(await withPrice())
    }
    expect(priced.slice(1)).toEqual([null, null, null])
    // No units, or no list: nothing is asked.
    priced.length = 0
    finished({})
    const before = seen().length
    await facts(await withPrice())
    finished()
    await facts(await withPrice({ prices: null }))
    expect(priced).toEqual([null, null])
    expect(
      seen()
        .slice(before)
        .some(request => request.path?.startsWith(PRICES) === true),
    ).toBe(false)
  })

  it('ends a job whose result the upstream refused with the failure its table gives', async () => {
    const table: readonly (readonly [Reply, unknown])[] = [
      [
        {
          status: 422,
          body: JSON.stringify({ detail: [{ loc: ['body', 'prompt'], msg: 'Field required' }] }),
        },
        failure('input-rejected', 'job-input-rejected: body.prompt: Field required', '422'),
      ],
      [
        { status: 499, body: JSON.stringify({ detail: 'Request was cancelled' }) },
        [{ kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } }],
      ],
      [NOT_FOUND, failure('output-unavailable', 'job-not-found: Not Found', '404')],
      [{ status: 401, body: '{}' }, failure('credential', 'http-401', '401')],
    ]
    for (const [reply, expected] of table) {
      completed(reply)
      expect(await facts(await follow())).toEqual(expected)
    }
  })

  it('answers from the status and what it says when the job is unknown, not answering, or in a state this transport does not know', async () => {
    on('GET', STATUS, NOT_FOUND)
    expect(await facts(await follow())).toEqual(
      failure('output-unavailable', 'job-not-found: Not Found', '404'),
    )
    for (const status of [429, 500, 503]) {
      on('GET', STATUS, { status, body: 'busy' })
      expect(await follow()).toEqual({ kind: 'unavailable', diagnostic: `status-${status}` })
    }
    for (const body of [JSON.stringify({ status: 'WEIRD' }), 'not json']) {
      on('GET', STATUS, { status: 200, body })
      expect(await facts(await follow())).toEqual(
        failure('upstream-protocol', 'job-status-unknown', null),
      )
    }
  })

  it('refuses a product from a host the route does not name, from a plain address, or past the bound, and waits for one that is not there yet', async () => {
    on('GET', PRODUCT, { status: 200, body: BYTES })
    for (const url of [
      local(PRODUCT, 'localhost'),
      `http://127.0.0.1:${server.url.port}${PRODUCT}`,
    ]) {
      completed({ status: 200, body: images(url) })
      expect(await facts(await follow())).toEqual(lostProduct('product-host', null))
    }
    expect(paths().filter(path => path === `GET ${PRODUCT}`)).toEqual([])
    completed({ status: 200, body: images(local(PRODUCT)) })
    expect(await facts(await follow({ maxProductBytes: 4 }))).toEqual(
      lostProduct('product-too-large', null),
    )
    for (const status of [404, 410]) {
      on('GET', PRODUCT, { status, body: 'gone' })
      expect(await facts(await follow())).toEqual(lostProduct('product-gone', String(status)))
    }
    on('GET', PRODUCT, { status: 503, body: 'later' })
    expect(await follow()).toEqual({ kind: 'unavailable', diagnostic: 'product-status-503' })
  })

  it('refuses a result that lists no product or is not an object', async () => {
    completed({ status: 200, body: JSON.stringify({ seed: 7 }) })
    expect(await facts(await follow())).toEqual(
      failure('upstream-protocol', 'job-no-product', null),
    )
    completed({ status: 200, body: JSON.stringify([images(local(PRODUCT))]) })
    expect(await facts(await follow())).toEqual(
      failure('upstream-protocol', 'job-result-not-an-object', null),
    )
  })

  it('never asks an address off the submission host, nor once stopped, and says unavailable for a host it cannot reach', async () => {
    const strangers = [local(STATUS, 'localhost'), `http://127.0.0.1:${server.url.port}${STATUS}`]
    for (const poll of strangers)
      expect(await facts(await follow({}, handle({ poll })))).toEqual(
        failure('upstream-protocol', 'job-address', null),
      )
    on('GET', STATUS, { status: 200, body: JSON.stringify({ status: 'COMPLETED' }) })
    for (const result of [null, local(BASE, 'localhost')])
      expect(await facts(await follow({}, handle({ result })))).toEqual(
        failure('upstream-protocol', 'job-without-result-address', null),
      )
    const stopped = new AbortController()
    stopped.abort()
    expect(await followJob(resources, route(), handle(), stopped.signal)).toEqual({
      kind: 'unavailable',
      diagnostic: 'stopped',
    })
    expect(paths()).toEqual([`GET ${STATUS}`, `GET ${STATUS}`])
    const unreachable = handle({ poll: 'https://127.0.0.1:1/status' })
    expect(
      await follow({ submission: new URL('https://127.0.0.1:1/fal-ai/flux/schnell') }, unreachable),
    ).toEqual({ kind: 'unavailable', diagnostic: 'network' })
  })
})

describe('the products of a result are the media of the output kind', () => {
  const file = (name: string, type: string) => ({
    url: local(`/files/${name}`),
    content_type: type,
  })
  const kinds = async (answer: JobAnswer<SentFact>) =>
    (await facts(answer)).flatMap(fact =>
      (fact as { kind: string }).kind === 'product'
        ? [(fact as { mediaType: string | null }).mediaType]
        : [],
    )

  it('takes the video of a translation, not its audio track or its subtitles', async () => {
    // The shape of probe P4 (2026-12-16), the addresses local.
    completed({
      status: 200,
      body: JSON.stringify({
        video: file('v.mp4', 'video/mp4'),
        audio: file('a.mp3', 'audio/mpeg'),
        subtitles: file('s.srt', 'application/x-subrip'),
        source_subtitles: file('t.srt', 'application/x-subrip'),
        // A medium of no stated type off the key named for the output is not a product.
        poster: { url: local('/files/p.bin') },
      }),
    })
    on('GET', '/files/v.mp4', {
      status: 200,
      body: BYTES,
      headers: { 'content-type': 'video/mp4' },
    })
    expect(await kinds(await follow({ output: 'video' }))).toEqual(['video/mp4'])
    expect(paths()).toEqual([`GET ${STATUS}`, `GET ${BASE}`, 'GET /files/v.mp4'])
  })

  it('takes each stem of a separation, nested as they are, in their order', async () => {
    // The shape of probe F9 (2026-12-16), the addresses local.
    const stem = (name: string, type: string) => ({
      audio: { ...file(name, 'audio/mpeg'), duration: 45.16 },
      type,
      description: type,
    })
    completed({
      status: 200,
      body: JSON.stringify({
        stems: [stem('1.mp3', 'speaker'), stem('2.mp3', 'sfx'), stem('3.mp3', 'bgm')],
      }),
    })
    for (const name of ['1.mp3', '2.mp3', '3.mp3'])
      on('GET', `/files/${name}`, {
        status: 200,
        body: BYTES,
        headers: { 'content-type': 'audio/mpeg' },
      })
    expect(await kinds(await follow({ output: 'voice' }))).toEqual([
      'audio/mpeg',
      'audio/mpeg',
      'audio/mpeg',
    ])
  })

  it('takes a medium typed as the output under a key of any name', async () => {
    completed({ status: 200, body: JSON.stringify({ outputs: [file('o.mp4', 'video/mp4')] }) })
    on('GET', '/files/o.mp4', {
      status: 200,
      body: BYTES,
      headers: { 'content-type': 'video/mp4' },
    })
    expect(await kinds(await follow({ output: 'video' }))).toEqual(['video/mp4'])
  })

  it('takes what the key named for the output holds whatever its type, and finds none for another kind', async () => {
    completed({
      status: 200,
      body: JSON.stringify({
        audio: { url: local('/files/a.bin') },
        video: file('v.mp4', 'video/mp4'),
      }),
    })
    on('GET', '/files/a.bin', {
      status: 200,
      body: BYTES,
      headers: { 'content-type': 'audio/wav' },
    })
    expect(await kinds(await follow({ output: 'voice' }))).toEqual(['audio/wav'])
    completed({ status: 200, body: JSON.stringify({ audio: file('a.mp3', 'audio/mpeg') }) })
    expect(await facts(await follow({ output: 'image' }))).toEqual(
      failure('upstream-protocol', 'job-no-product', null),
    )
  })
})

describe('stopping a queued job', () => {
  it('asks the cancel address with a PUT and the credential, and says the request went out', async () => {
    on('PUT', CANCEL, { status: 202, body: JSON.stringify({ status: 'CANCELLATION_REQUESTED' }) })
    expect(await stop()).toBe('requested')
    const [asked] = seen()
    expect(asked?.method).toBe('PUT')
    expect(asked?.path).toBe(CANCEL)
    expect(asked?.headers.authorization).toBe('Key test-key')
    expect(asked?.body.byteLength).toBe(0)
  })

  it('says unsupported without a cancel address, and unavailable for a refusal, a stranger address and a stopped ask', async () => {
    expect(await stop(handle({ cancel: null }))).toBe('unsupported')
    expect(seen()).toEqual([])
    on('PUT', CANCEL, { status: 500, body: 'busy' })
    expect(await stop()).toBe('unavailable')
    on('PUT', CANCEL, NOT_FOUND)
    expect(await stop()).toBe('unavailable')
    expect(await stop(handle({ cancel: local(CANCEL, 'localhost') }))).toBe('unavailable')
    const stopped = new AbortController()
    stopped.abort()
    expect(await stop(handle(), stopped.signal)).toBe('unavailable')
    expect(paths()).toEqual([`PUT ${CANCEL}`, `PUT ${CANCEL}`])
  })
})
