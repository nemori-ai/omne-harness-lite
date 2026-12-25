// A job is asked how it is doing, or to stop, only at the host its submission named; neither sends it again.
// A product is taken without the credential, from a named host only, and answers unavailable while it may still come.
import type { WriteStream } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { request, type RequestOptions } from 'node:https'
import type { GenerationMediaOutput, ModelFault } from '@omne-harness/model-contract'
import type {
  JobAnswer,
  JobCancelAnswer,
  JobHandle,
  ProductFact,
  SentFact,
} from '@omne-harness/model-contract/provider'
import { plainDecimal } from './chat-completions/decimal.ts'
import type { ExchangeResources } from './http.ts'
import { openProductFiles, type ProductFiles } from './product-files.ts'
import { said } from './termination.ts'
import { wordsOfBody } from './upstream-words.ts'

export type JobRoute = Readonly<{
  submission: URL
  authorization: string
  productHosts: readonly string[]
  output: GenerationMediaOutput
  unitsHeader: string | null
  timeoutMs: number
  maxBodyBytes: number
  maxProductBytes: number
  prices: URL | null
  account(units: string | null, cost: number | null, price: ListedPrice | null): readonly SentFact[]
}>

export type ListedPrice = Readonly<{ lexeme: string; unit: string; currency: string }>

type Answer = JobAnswer<SentFact>
export type Ask = Readonly<{
  method: 'GET' | 'PUT' | 'POST' | 'DELETE'
  url: URL
  headers: Readonly<Record<string, string>>
  timeoutMs: number
  maxBytes: number
  body?: Uint8Array
}>
export type Fetched =
  | Readonly<{ kind: 'done'; status: number; headers: IncomingHttpHeaders; bytes: Buffer }>
  | Readonly<{ kind: 'failed'; diagnostic: string }>
type Done = Extract<Fetched, { kind: 'done' }>
type Listed = Readonly<{ url: string; mediaType: string | null }>
type Taken = Readonly<{ product: ProductFact }> | Readonly<{ answer: Answer }>

const unavailable = (diagnostic: string): Answer => ({ kind: 'unavailable', diagnostic })

/** The states a job may be in; the two families of interfaces name them in their own case. */
const RUNNING = new Set([
  'IN_QUEUE',
  'IN_PROGRESS',
  'pending',
  'queued_at_provider',
  'in_progress',
  'generating',
])
const COMPLETED = new Set(['COMPLETED', 'completed'])
const CANCELLED = new Set(['CANCELLED', 'cancelled'])
const FAILED = new Set(['FAILED', 'failed', 'EXPIRED', 'expired'])

async function* only(facts: readonly SentFact[]): AsyncGenerator<SentFact, void, undefined> {
  yield* facts
}

export const finishedJob = (facts: readonly SentFact[]): Answer => ({
  kind: 'finished',
  facts: only(facts),
})

export function failedJob(
  cause: ModelFault['cause'],
  diagnostic: string,
  status: number | null,
  words: string | null = null,
): Answer {
  const upstreamStatus = status === null ? null : String(status)
  const fault = said({ cause, diagnostic, upstreamStatus } as ModelFault, words)
  return finishedJob([{ kind: 'ended', termination: { kind: 'failed', fault } }])
}

function lostProduct(diagnostic: string, status: number | null): Answer {
  const upstreamStatus = status === null ? null : String(status)
  const fault = { cause: 'output-unavailable', diagnostic, upstreamStatus, made: true } as const
  return finishedJob([{ kind: 'ended', termination: { kind: 'failed', fault } }])
}

export function fetchBytes(
  resources: ExchangeResources,
  ask: Ask,
  signal: AbortSignal,
  into: (() => WriteStream) | null = null,
): Promise<Fetched> {
  if (resources.closed || signal.aborted)
    return Promise.resolve<Fetched>({ kind: 'failed', diagnostic: 'stopped' })
  return new Promise<Fetched>(resolve => {
    let settled = false
    let file: WriteStream | null = null
    const finish = (value: Fetched) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      if (value.kind === 'failed') file?.destroy()
      resolve(value)
    }
    const fail = (diagnostic: string) => {
      req.destroy()
      finish({ kind: 'failed', diagnostic })
    }
    const options: RequestOptions = {
      method: ask.method,
      agent: resources.agent,
      ...(resources.tls === undefined ? {} : { ca: resources.tls.ca }),
      headers: ask.headers,
      timeout: ask.timeoutMs,
    }
    const req = request(ask.url, options, res => {
      const status = res.statusCode ?? 0
      const sink = into !== null && status === 200 ? into() : null
      file = sink
      sink?.on('error', () => fail('product-write'))
      const chunks: Buffer[] = []
      let bytes = 0
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.byteLength
        if (bytes > ask.maxBytes) return fail('body-too-large')
        if (sink === null) chunks.push(chunk)
        else if (!sink.write(chunk)) {
          res.pause()
          sink.once('drain', () => res.resume())
        }
      })
      res.on('end', () => {
        const done: Fetched = {
          kind: 'done',
          status,
          headers: res.headers,
          bytes: Buffer.concat(chunks),
        }
        if (sink === null) return finish(done)
        sink.once('finish', () => finish(done))
        sink.end()
      })
      res.on('error', () => fail('body-read'))
    })
    const abort = () => fail('stopped')
    signal.addEventListener('abort', abort, { once: true })
    req.on('timeout', () => fail('timeout'))
    req.on('error', () => finish({ kind: 'failed', diagnostic: 'network' }))
    req.end(ask.body)
  })
}

export function addressOf(address: string | null, host: string): URL | null {
  if (address === null || !URL.canParse(address)) return null
  const url = new URL(address)
  return url.protocol === 'https:' && url.host === host && url.username === '' ? url : null
}

export function refusalOf({ status, bytes }: Pick<Done, 'status' | 'bytes'>): Answer | null {
  if (status >= 200 && status < 300) return null
  if (status === 429 || status >= 500) return unavailable(`status-${status}`)
  const words = wordsOfBody(bytes.toString('utf8'))
  if (status === 404) return failedJob('output-unavailable', 'job-not-found', status, words)
  if (status === 401 || status === 403)
    return failedJob('credential', `http-${status}`, status, words)
  return failedJob('upstream-protocol', `http-${status}`, status, words)
}

function resultRefusalOf(got: Pick<Done, 'status' | 'bytes'>): Answer | null {
  const { status, bytes } = got
  if (status === 422) {
    const words = wordsOfBody(bytes.toString('utf8'))
    return failedJob('input-rejected', 'job-input-rejected', status, words)
  }
  if (status === 499)
    return finishedJob([{ kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } }])
  return refusalOf(got)
}

function recordOf(bytes: Buffer): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const NAMED: Readonly<Record<GenerationMediaOutput, readonly string[]>> = {
  image: ['images', 'image'],
  video: ['video'],
  voice: ['audio'],
}
const FAMILY: Readonly<Record<GenerationMediaOutput, string>> = {
  image: 'image/',
  video: 'video/',
  voice: 'audio/',
}
const ADDRESS_LISTS = ['unsigned_urls', 'urls']
const RESULT_DEPTH = 4

function listProducts(
  body: Record<string, unknown>,
  output: GenerationMediaOutput,
): readonly Listed[] {
  const found: Listed[] = []
  const of = (mediaType: string | null, named: boolean) =>
    mediaType === null ? named : named || mediaType.startsWith(FAMILY[output])
  const visit = (value: unknown, named: boolean, depth: number): void => {
    if (depth > RESULT_DEPTH || typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, named, depth + 1)
      return
    }
    const { url, content_type: type } = value as Record<string, unknown>
    const mediaType = typeof type === 'string' ? type : null
    if (typeof url === 'string') {
      if (of(mediaType, named)) found.push({ url, mediaType })
      return
    }
    for (const [key, inner] of Object.entries(value))
      if (!ADDRESS_LISTS.includes(key)) visit(inner, NAMED[output].includes(key), depth + 1)
  }
  visit(body, false, 0)
  // One product may be named twice, plain and signed; the plain name is the one taken.
  const addresses = body['unsigned_urls'] ?? body['urls']
  for (const item of Array.isArray(addresses) ? addresses : [addresses])
    if (typeof item === 'string') found.push({ url: item, mediaType: null })
    else visit(item, true, RESULT_DEPTH)
  return found
}

async function listedPrice(
  resources: ExchangeResources,
  route: JobRoute,
  signal: AbortSignal,
): Promise<ListedPrice | null> {
  if (route.prices === null) return null
  const ask = { method: 'GET', url: route.prices, headers: headersOf(route) } as const
  const limits = { timeoutMs: route.timeoutMs, maxBytes: route.maxBodyBytes }
  const got = await fetchBytes(resources, { ...ask, ...limits }, signal)
  if (got.kind === 'failed' || got.status !== 200) return null
  const listed = recordOf(got.bytes)?.['prices']
  if (!Array.isArray(listed) || listed.length !== 1) return null
  const [entry] = listed as unknown[]
  if (typeof entry !== 'object' || entry === null) return null
  const { unit_price: price, unit, currency } = entry as Record<string, unknown>
  const lexeme =
    typeof price === 'number' && Number.isFinite(price) && price >= 0
      ? plainDecimal(String(price))
      : null
  return lexeme === null || typeof unit !== 'string' || typeof currency !== 'string'
    ? null
    : { lexeme, unit, currency }
}

function reportedCostOf(body: Record<string, unknown>): number | null {
  const usage = body['usage']
  if (typeof usage !== 'object' || usage === null) return null
  const cost = (usage as Record<string, unknown>)['cost']
  return typeof cost === 'number' && Number.isFinite(cost) ? cost : null
}

export function hostAllowed(url: URL, hosts: readonly string[], submissionHost: string): boolean {
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  if (url.host === submissionHost) return true
  return hosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))
}

function headerText(headers: IncomingHttpHeaders, name: string | null): string | null {
  const value = name === null ? undefined : headers[name]
  const text = Array.isArray(value) ? value[0] : value
  return text === undefined || text === '' ? null : text
}

const headersOf = (route: JobRoute) => ({
  authorization: route.authorization,
  accept: 'application/json',
})

async function takeProduct(
  resources: ExchangeResources,
  route: JobRoute,
  listed: Listed,
  index: number,
  files: ProductFiles,
  signal: AbortSignal,
): Promise<Taken> {
  const url = URL.canParse(listed.url) ? new URL(listed.url) : null
  if (url === null || !hostAllowed(url, route.productHosts, route.submission.host))
    return { answer: lostProduct('product-host', null) }
  // A product on the submission's own host is taken with the credential, as the endpoint's answer would be.
  const headers = url.host === route.submission.host ? headersOf(route) : { accept: '*/*' }
  const got = await fetchBytes(
    resources,
    {
      method: 'GET',
      url,
      headers,
      timeoutMs: route.timeoutMs,
      maxBytes: route.maxProductBytes,
    },
    signal,
    () => files.write(index),
  )
  if (got.kind === 'failed')
    return {
      answer:
        got.diagnostic === 'body-too-large'
          ? lostProduct('product-too-large', null)
          : unavailable(got.diagnostic),
    }
  if (got.status === 404 || got.status === 410)
    return { answer: lostProduct('product-gone', got.status) }
  if (got.status !== 200) return { answer: unavailable(`product-status-${got.status}`) }
  const claimed = got.headers['content-type']
  const mediaType = listed.mediaType ?? (typeof claimed === 'string' ? claimed : null)
  return {
    product: {
      kind: 'product',
      index: String(index),
      output: route.output,
      mediaType,
      bytes: files.read(index),
    },
  }
}

async function takeListed(
  resources: ExchangeResources,
  route: JobRoute,
  listed: readonly Listed[],
  units: string | null,
  cost: number | null,
  signal: AbortSignal,
): Promise<Answer> {
  const files = await openProductFiles(resources)
  if (files === null) return unavailable('product-files')
  const products: ProductFact[] = []
  for (const [index, item] of listed.entries()) {
    const taken = await takeProduct(resources, route, item, index, files, signal)
    if ('answer' in taken) {
      await files.discard()
      return taken.answer
    }
    products.push(taken.product)
  }
  const price = cost === null && units !== null ? await listedPrice(resources, route, signal) : null
  const facts: readonly SentFact[] = [
    ...products,
    ...route.account(units, cost, price),
    { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
  ]
  return { kind: 'finished', facts: files.facts(facts) }
}

async function takeResult(
  resources: ExchangeResources,
  route: JobRoute,
  address: URL,
  signal: AbortSignal,
): Promise<Answer> {
  const got = await fetchBytes(
    resources,
    {
      method: 'GET',
      url: address,
      headers: headersOf(route),
      timeoutMs: route.timeoutMs,
      maxBytes: route.maxBodyBytes,
    },
    signal,
  )
  if (got.kind === 'failed') return unavailable(got.diagnostic)
  const refused = resultRefusalOf(got)
  if (refused !== null) return refused
  const body = recordOf(got.bytes)
  if (body === null) return failedJob('upstream-protocol', 'job-result-not-an-object', null)
  const listed = listProducts(body, route.output)
  if (listed.length === 0) return failedJob('upstream-protocol', 'job-no-product', null)
  return takeListed(
    resources,
    route,
    listed,
    headerText(got.headers, route.unitsHeader),
    reportedCostOf(body),
    signal,
  )
}

/** One look at a job: still going, or finished with its products taken, or not answered this time. */
export async function followJob(
  resources: ExchangeResources,
  route: JobRoute,
  job: JobHandle,
  signal: AbortSignal,
): Promise<Answer> {
  const poll = addressOf(job.poll, route.submission.host)
  if (poll === null) return failedJob('upstream-protocol', 'job-address', null)
  const got = await fetchBytes(
    resources,
    {
      method: 'GET',
      url: poll,
      headers: headersOf(route),
      timeoutMs: route.timeoutMs,
      maxBytes: route.maxBodyBytes,
    },
    signal,
  )
  if (got.kind === 'failed') return unavailable(got.diagnostic)
  const refused = refusalOf(got)
  if (refused !== null) return refused
  const body = recordOf(got.bytes)
  const state = body?.['status']
  if (typeof state !== 'string') return failedJob('upstream-protocol', 'job-status-unknown', null)
  if (RUNNING.has(state)) return { kind: 'running' }
  if (CANCELLED.has(state))
    return finishedJob([{ kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } }])
  if (FAILED.has(state))
    return failedJob(
      'output-unavailable',
      'job-failed',
      null,
      wordsOfBody(got.bytes.toString('utf8')),
    )
  if (!COMPLETED.has(state)) return failedJob('upstream-protocol', 'job-status-unknown', null)
  if (job.result === null) {
    const listed = listProducts(body ?? {}, route.output)
    if (listed.length === 0)
      return failedJob('upstream-protocol', 'job-without-result-address', null)
    return takeListed(
      resources,
      route,
      listed,
      headerText(got.headers, route.unitsHeader),
      reportedCostOf(body ?? {}),
      signal,
    )
  }
  const result = addressOf(job.result, route.submission.host)
  if (result === null) return failedJob('upstream-protocol', 'job-without-result-address', null)
  return takeResult(resources, route, result, signal)
}

export async function cancelJob(
  resources: ExchangeResources,
  route: JobRoute,
  job: JobHandle,
  signal: AbortSignal,
): Promise<JobCancelAnswer> {
  if (job.cancel === null) return 'unsupported'
  const url = addressOf(job.cancel, route.submission.host)
  if (url === null) return 'unavailable'
  const asked = await fetchBytes(
    resources,
    {
      method: 'PUT',
      url,
      headers: { ...headersOf(route), 'content-length': '0' },
      timeoutMs: route.timeoutMs,
      maxBytes: route.maxBodyBytes,
    },
    signal,
  )
  return asked.kind === 'done' && asked.status >= 200 && asked.status < 300
    ? 'requested'
    : 'unavailable'
}
