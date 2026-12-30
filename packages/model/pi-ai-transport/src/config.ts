import type { JsonLimits } from '@omne-harness/json-text'
import type { ModelKind } from '@omne-harness/model-contract'
import type { ConnectRetryDiagnostic } from './diagnostics.ts'
import type { PiFamilyContributions } from './family.ts'
import { isPlainHttpsUrl, isPlainWssUrl } from './http.ts'
import type { LiveCreate } from './live/direct.ts'
import type { LiveSocketFactory } from './live/session.ts'
import { isPositiveInteger, isTimerDuration, MAX_TIMER_MS } from './limits.ts'
import type { PiMediaReader } from './media.ts'
import { networkInternalsOf, type NetworkInternals, type NetworkResources } from './network.ts'

export type RouteAccounting = Readonly<{
  place: string
  costUnit: string
  generation?: Readonly<{ requestHeader: string; path: string }>
  prices?: Readonly<{ url: string; query: string }>
}>

export type PiRouteAuth = Readonly<{ kind: 'bearer' | 'key'; item: string }> | null

/** The interface an engine speaks at the gateway. */
export type EngineEndpoint = 'chat-completions' | 'messages' | 'responses'

export type DecisionsEndpoint = 'decisions' | 'decisions-v1'

export type LiveEndpoint = 'live-sessions'

export type LiveDirectEndpoint = 'live-sessions-direct'

export type GenerationEndpoint =
  | 'images'
  | 'queue'
  | 'videos'
  | 'speech'
  | 'transcriptions'
  | 'completions-media'

export type EmbeddingEndpoint = 'embeddings' | 'embeddings-jina'
export type RerankEndpoint = 'rerank' | 'rerank-jina'

export type ProviderEndpoint =
  | EngineEndpoint
  | DecisionsEndpoint
  | LiveEndpoint
  | LiveDirectEndpoint
  | GenerationEndpoint
  | EmbeddingEndpoint
  | RerankEndpoint

export type Framing = 'events' | 'whole' | 'socket' | 'peer' | 'job' | 'media'

/** Every interface a provider can offer, with the kind of model it serves and its framing. */
export const PROTOCOLS = {
  'chat-completions': { kind: 'llm', framing: 'events' },
  messages: { kind: 'llm', framing: 'events' },
  responses: { kind: 'llm', framing: 'events' },
  decisions: { kind: 'decisions', framing: 'whole' },
  'decisions-v1': { kind: 'decisions', framing: 'whole' },
  'live-sessions': { kind: 'live', framing: 'socket' },
  'live-sessions-direct': { kind: 'live', framing: 'peer' },
  images: { kind: 'generation', framing: 'events' },
  queue: { kind: 'generation', framing: 'job' },
  videos: { kind: 'generation', framing: 'job' },
  speech: { kind: 'generation', framing: 'media' },
  transcriptions: { kind: 'generation', framing: 'whole' },
  'completions-media': { kind: 'generation', framing: 'events' },
  embeddings: { kind: 'embedding', framing: 'whole' },
  'embeddings-jina': { kind: 'embedding', framing: 'whole' },
  rerank: { kind: 'rerank', framing: 'whole' },
  'rerank-jina': { kind: 'rerank', framing: 'whole' },
} as const satisfies Readonly<
  Record<ProviderEndpoint, Readonly<{ kind: ModelKind; framing: Framing }>>
>

export function isProviderEndpoint(name: string): name is ProviderEndpoint {
  return Object.hasOwn(PROTOCOLS, name)
}

export type PiRouteEndpoint = Readonly<{
  url: string
  endMarker: string | null
  requestEncoding?: 'gzip'
}>
export type CheckedEndpoint = Readonly<{
  url: URL
  endMarker: string | null
  requestEncoding: 'gzip' | null
}>

export type PiRouteUploads = Readonly<{
  url: string
  hosts: readonly string[]
  lifetime: Readonly<{ header: string; field: string }>
}>
export type PiRouteBatches = Readonly<{
  url: string
  paths: Readonly<Partial<Record<EngineEndpoint, string>>>
  cancels: boolean
  files?: string
  priceRatio?: string
}>
export type PiRoute = Readonly<{
  endpoints: Readonly<Partial<Record<ProviderEndpoint, PiRouteEndpoint>>>
  accounting: RouteAccounting
  auth: PiRouteAuth
  productHosts?: readonly string[]
  uploads?: PiRouteUploads
  batches?: PiRouteBatches
}>
export type CheckedUploads = Readonly<{
  url: URL
  hosts: readonly string[]
  lifetime: Readonly<{ header: string; field: string }>
}>

export type CheckedBatches = Omit<PiRouteBatches, 'url' | 'files'> &
  Readonly<{ url: URL; files?: URL }>

export type PiCredentialSlot = Readonly<{ read(): ReadonlyMap<string, string> | undefined }>

export const MAX_CONNECT_RETRIES = 8

export type ConnectRetryLimits = Readonly<{
  backoffMs: readonly number[]
}>

export type PiTransportLimits = Readonly<{
  connectTimeoutMs: number | null
  streamStallTimeoutMs?: number
  connectRetry?: ConnectRetryLimits
  maxDecisionBytes?: number
  /** The most bytes the vectors of one embedding call take in its result. */
  maxVectorBytes?: number
  maxProductBytes?: number
  maxDownloadBytes?: number
  maxRequestBytes?: number
  carriedMediaBytes?: number
  maxErrorBodyBytes: number
  json: JsonLimits
}>

export type FrameLimits = Readonly<{ maxEventBytes: number; json: JsonLimits }>

export type PiTransportConfig = Readonly<{
  network: NetworkResources
  families: PiFamilyContributions
  routes: Readonly<Record<string, PiRoute>>
  credential: PiCredentialSlot
  limits: PiTransportLimits
  now: () => number
  onConnectRetry?: (event: ConnectRetryDiagnostic) => void
  onResponseBody?: () => void
  /** Reads the media of this transport's requests; absent, a request that refers to media is unavailable. */
  media?: PiMediaReader
  liveSocket?: LiveSocketFactory
  liveCreate?: LiveCreate
}>

/** The route of one dispatch: the endpoint its engine speaks, with the accounting and auth. */
export type CheckedRoute = CheckedEndpoint &
  Readonly<{
    framing: Framing
    accounting: RouteAccounting
    auth: PiRouteAuth
    uploads?: CheckedUploads
  }>

export type CheckedProviderRoute = Readonly<{
  endpoints: ReadonlyMap<ProviderEndpoint, CheckedEndpoint>
  accounting: RouteAccounting
  auth: PiRouteAuth
  productHosts: readonly string[]
  uploads?: CheckedUploads
  batches?: CheckedBatches
}>

const ENGINE_ENDPOINTS: readonly EngineEndpoint[] = ['chat-completions', 'messages', 'responses']

/** Whether a protocol name is an interface some engine of this transport speaks. */
export function isEngineEndpoint(name: string): name is EngineEndpoint {
  return ENGINE_ENDPOINTS.some(item => item === name)
}

/** The route a dispatch takes; undefined when the provider has no endpoint for this engine. */
export function routeFor(
  route: CheckedProviderRoute,
  endpoint: ProviderEndpoint,
): CheckedRoute | undefined {
  const found = route.endpoints.get(endpoint)
  if (found === undefined) return undefined
  const { framing } = PROTOCOLS[endpoint]
  const { accounting, auth, uploads } = route
  return {
    ...found,
    framing,
    accounting,
    auth,
    ...(uploads === undefined ? {} : { uploads }),
  }
}

export type { PiMediaReader } from './media.ts'
export type CheckedConfig = Readonly<{
  network: NetworkInternals
  families: PiFamilyContributions
  routes: ReadonlyMap<string, CheckedProviderRoute>
  credential: PiCredentialSlot
  limits: PiTransportLimits
  now: () => number
  onConnectRetry?: ((event: ConnectRetryDiagnostic) => void) | undefined
  onResponseBody?: (() => void) | undefined
  media?: PiMediaReader | undefined
  liveSocket?: LiveSocketFactory | undefined
  liveCreate?: LiveCreate | undefined
}>

const JSON_LIMIT_NAMES = [
  'maxBytes',
  'maxDepth',
  'maxItems',
  'maxMembers',
  'maxStringLength',
  'maxNumberLength',
] as const satisfies readonly (keyof JsonLimits)[]

export function checkConfig(config: PiTransportConfig): CheckedConfig {
  if (!isObject(config.families) || typeof config.families.acquire !== 'function')
    throw new RangeError('families must have an acquire function')
  if (!isObject(config.credential) || typeof config.credential.read !== 'function')
    throw new RangeError('credential must have a read function')
  if (typeof config.now !== 'function') throw new RangeError('now must be a function')
  for (const name of [
    'onConnectRetry',
    'onResponseBody',
    'media',
    'liveSocket',
    'liveCreate',
  ] as const)
    if (config[name] !== undefined && typeof config[name] !== 'function')
      throw new RangeError(`${name} must be absent or a function`)
  const network = networkInternalsOf(config.network)
  return {
    network,
    families: config.families,
    routes: checkRoutes(config.routes),
    credential: config.credential,
    limits: checkLimits(config.limits),
    now: config.now,
    onConnectRetry: config.onConnectRetry,
    onResponseBody: config.onResponseBody,
    media: config.media,
    liveSocket: config.liveSocket,
    liveCreate: config.liveCreate,
  }
}

function checkEndpoint(endpoint: PiRouteEndpoint, socket: boolean): CheckedEndpoint {
  if (!isObject(endpoint)) throw new RangeError('each route endpoint must be an object')
  const url =
    typeof endpoint.url === 'string' && URL.canParse(endpoint.url) ? new URL(endpoint.url) : null
  const plain = socket ? isPlainWssUrl : isPlainHttpsUrl
  if (!plain(url))
    throw new RangeError(
      socket
        ? 'each live route url must be a wss: URL without credentials, query or fragment'
        : 'each route url must be an https: URL without credentials, query or fragment',
    )
  if (endpoint.endMarker !== null && typeof endpoint.endMarker !== 'string')
    throw new RangeError('each route endMarker must be a string or null')
  const { requestEncoding } = endpoint
  if (requestEncoding !== undefined && requestEncoding !== 'gzip')
    throw new RangeError('each route requestEncoding must be gzip or absent')
  return { url, endMarker: endpoint.endMarker, requestEncoding: requestEncoding ?? null }
}

function checkRoutes(
  routes: Readonly<Record<string, PiRoute>>,
): ReadonlyMap<string, CheckedProviderRoute> {
  if (!isObject(routes) || Array.isArray(routes)) throw new RangeError('routes must be an object')
  const checked = new Map<string, CheckedProviderRoute>()
  for (const [provider, route] of Object.entries(routes)) {
    if (!isObject(route) || !isObject(route.endpoints) || Array.isArray(route.endpoints))
      throw new RangeError('each route must be an object with endpoints')
    const endpoints = new Map<ProviderEndpoint, CheckedEndpoint>()
    for (const [name, endpoint] of Object.entries(route.endpoints)) {
      if (!isProviderEndpoint(name))
        throw new RangeError(`a route names an unknown endpoint: ${name}`)
      if (endpoint !== undefined) {
        if (PROTOCOLS[name].framing !== 'events' && endpoint.endMarker !== null)
          throw new RangeError(`the ${name} endpoint does not read an event stream`)
        endpoints.set(name, checkEndpoint(endpoint, PROTOCOLS[name].framing === 'socket'))
      }
    }
    if (endpoints.size === 0) throw new RangeError('each route needs at least one endpoint')
    checked.set(provider, {
      endpoints,
      accounting: checkAccounting(route.accounting),
      auth: checkAuth(route.auth),
      productHosts: checkProductHosts(route.productHosts),
      ...(route.uploads === undefined ? {} : { uploads: checkUploads(route.uploads) }),
      ...(route.batches === undefined ? {} : { batches: checkBatches(route.batches) }),
    })
  }
  return checked
}

const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/u

function checkProductHosts(hosts: readonly string[] | undefined): readonly string[] {
  if (hosts === undefined) return []
  if (
    !Array.isArray(hosts) ||
    !hosts.every(host => typeof host === 'string' && HOST_NAME.test(host))
  )
    throw new RangeError('each route productHosts must be absent or a list of dotted host names')
  return Object.freeze([...hosts])
}

const HEADER_NAME = /^[a-z][a-z0-9-]{0,63}$/u

function checkUploads(uploads: PiRouteUploads): CheckedUploads {
  const url = isObject(uploads) && URL.canParse(uploads.url) ? new URL(uploads.url) : null
  if (
    url === null ||
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.hash !== ''
  )
    throw new RangeError(
      'each route uploads url must be an https: URL without credentials or fragment',
    )
  const hosts = checkProductHosts(uploads.hosts)
  const { header, field } = isObject(uploads.lifetime)
    ? uploads.lifetime
    : { header: '', field: '' }
  if (
    typeof header !== 'string' ||
    !HEADER_NAME.test(header) ||
    typeof field !== 'string' ||
    field === ''
  )
    throw new RangeError('each route uploads lifetime names a header and a field')
  return Object.freeze({ url, hosts, lifetime: Object.freeze({ header, field }) })
}

const PRICE_RATIO = /^(?:0(?:\.[0-9]+)?|1)$/u

function checkBatches(batches: PiRouteBatches): CheckedBatches {
  const under = (text: string): URL => {
    const url = URL.canParse(text) ? new URL(text) : null
    if (isPlainHttpsUrl(url) && !url.pathname.endsWith('/')) return url
    throw new RangeError(
      'each route batches url and files must be an https: URL without credentials, query, fragment or closing slash',
    )
  }
  const url = under(isObject(batches) ? batches.url : '')
  const files = batches.files === undefined ? undefined : under(batches.files)
  if (files !== undefined && files.host !== url.host)
    throw new RangeError('each route batches files must be on the host of its url')
  const { priceRatio } = batches
  if (priceRatio !== undefined && !PRICE_RATIO.test(priceRatio))
    throw new RangeError('each route batches priceRatio must be a decimal from 0 to 1')
  const paths = isObject(batches.paths) ? Object.entries(batches.paths) : []
  if (
    paths.length === 0 ||
    !paths.every(([name, path]) => isEngineEndpoint(name) && String(path).startsWith('/'))
  )
    throw new RangeError('each route batches paths names the path of a chat interface')
  if (typeof batches.cancels !== 'boolean')
    throw new RangeError('each route batches cancels must be true or false')
  return Object.freeze({
    url,
    paths: Object.freeze({ ...batches.paths }),
    cancels: batches.cancels,
    ...(files === undefined ? {} : { files }),
    ...(priceRatio === undefined ? {} : { priceRatio }),
  })
}

function checkAuth(auth: PiRouteAuth): PiRouteAuth {
  if (auth === null) return null
  if (
    !isObject(auth) ||
    (auth.kind !== 'bearer' && auth.kind !== 'key') ||
    typeof auth.item !== 'string' ||
    auth.item === ''
  )
    throw new RangeError('each route auth must be null or a bearer or key of a non-empty item')
  return { kind: auth.kind, item: auth.item }
}

function checkAccounting(accounting: RouteAccounting): RouteAccounting {
  if (
    !isObject(accounting) ||
    typeof accounting.place !== 'string' ||
    accounting.place === '' ||
    typeof accounting.costUnit !== 'string' ||
    accounting.costUnit === ''
  )
    throw new RangeError('each route accounting must have a non-empty place and costUnit')
  const { place, costUnit, generation, prices } = accounting
  if (
    generation !== undefined &&
    (!isObject(generation) ||
      typeof generation.requestHeader !== 'string' ||
      generation.requestHeader === '' ||
      typeof generation.path !== 'string' ||
      !generation.path.startsWith('/'))
  )
    throw new RangeError('a route accounting that states generation must name its header and path')
  if (
    prices !== undefined &&
    (!isObject(prices) ||
      typeof prices.url !== 'string' ||
      !URL.canParse(prices.url) ||
      new URL(prices.url).protocol !== 'https:' ||
      typeof prices.query !== 'string' ||
      prices.query === '')
  )
    throw new RangeError('a route accounting that states prices must name an https list and query')
  return {
    place,
    costUnit,
    ...(generation === undefined
      ? {}
      : { generation: { requestHeader: generation.requestHeader, path: generation.path } }),
    ...(prices === undefined ? {} : { prices: { url: prices.url, query: prices.query } }),
  }
}

function checkLimits(limits: PiTransportLimits): PiTransportLimits {
  if (!isObject(limits)) throw new RangeError('limits must be an object')
  const {
    connectTimeoutMs,
    streamStallTimeoutMs,
    connectRetry,
    maxDecisionBytes,
    maxVectorBytes,
    maxProductBytes,
    maxDownloadBytes,
    maxRequestBytes,
    carriedMediaBytes,
    maxErrorBodyBytes,
    json,
  } = limits
  if (connectTimeoutMs !== null && !isTimerDuration(connectTimeoutMs))
    throw new RangeError(
      `limits.connectTimeoutMs must be null or a positive integer of at most ${MAX_TIMER_MS}`,
    )
  if (streamStallTimeoutMs !== undefined && !isTimerDuration(streamStallTimeoutMs))
    throw new RangeError(
      `limits.streamStallTimeoutMs must be absent or a positive integer of at most ${MAX_TIMER_MS}`,
    )
  const checkedRetry = checkConnectRetry(connectRetry)
  const byteLimits = {
    maxDecisionBytes,
    maxVectorBytes,
    maxProductBytes,
    maxDownloadBytes,
    maxRequestBytes,
    carriedMediaBytes,
  }
  for (const [name, limit] of Object.entries(byteLimits))
    if (limit !== undefined && !isPositiveInteger(limit))
      throw new RangeError(`limits.${name} must be absent or a positive integer`)
  if (!isPositiveInteger(maxErrorBodyBytes))
    throw new RangeError('limits.maxErrorBodyBytes must be a positive integer')
  return Object.freeze({
    connectTimeoutMs,
    ...(streamStallTimeoutMs === undefined ? {} : { streamStallTimeoutMs }),
    ...(checkedRetry === undefined ? {} : { connectRetry: checkedRetry }),
    ...(maxDecisionBytes === undefined ? {} : { maxDecisionBytes }),
    ...(maxVectorBytes === undefined ? {} : { maxVectorBytes }),
    ...(maxProductBytes === undefined ? {} : { maxProductBytes }),
    ...(maxDownloadBytes === undefined ? {} : { maxDownloadBytes }),
    ...(maxRequestBytes === undefined ? {} : { maxRequestBytes }),
    ...(carriedMediaBytes === undefined ? {} : { carriedMediaBytes }),
    maxErrorBodyBytes,
    json: checkJsonLimits(json),
  })
}

export function checkJsonLimits(json: JsonLimits): JsonLimits {
  if (!isObject(json)) throw new RangeError('limits.json must be an object')
  for (const name of JSON_LIMIT_NAMES)
    if (!isPositiveInteger(json[name]))
      throw new RangeError(`limits.json.${name} must be a positive integer`)
  return Object.freeze({ ...json })
}

function checkConnectRetry(retry: ConnectRetryLimits | undefined): ConnectRetryLimits | undefined {
  if (retry === undefined) return undefined
  if (!isObject(retry)) throw new RangeError('limits.connectRetry must be absent or an object')
  const { backoffMs } = retry
  const delays: unknown[] = Array.isArray(backoffMs) ? Array.from(backoffMs as unknown[]) : []
  if (
    !Array.isArray(backoffMs) ||
    delays.length > MAX_CONNECT_RETRIES ||
    !delays.every(isTimerDuration)
  )
    throw new RangeError(
      `limits.connectRetry.backoffMs must be a list of at most ${MAX_CONNECT_RETRIES} positive integers of at most ${MAX_TIMER_MS}`,
    )
  return Object.freeze({ backoffMs: Object.freeze(delays as number[]) })
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}
