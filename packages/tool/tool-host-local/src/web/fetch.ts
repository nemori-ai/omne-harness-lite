import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FetchedPage, WebFailure } from '@omne-harness/tool-definitions'
import { Agent, ProxyAgent, fetch as undiciFetch, type Response } from 'undici'
import { classifyThrown, decodeText, parseContentType, readCapped } from './body.ts'
import { htmlToMarkdown } from './markdown.ts'

/** Makes text of a body that is not text; or says why there is none. */
export type BodyReader = Readonly<{
  maxBytes: number
  read(
    body: Uint8Array,
    signal: AbortSignal,
  ): Promise<Readonly<{ text: string }> | Readonly<{ problem: string }>>
}>

export type WebFetchOptions = Readonly<{
  maxRedirects: number
  timeoutMs: number
  maxBodyBytes: number
  /** An http or https proxy every request goes out through, with its user and password in the address where it takes them. The proxy looks the hosts up. */
  proxy?: string | undefined
  /** What reads a body of a type that is not text, by media type. A type without one is not read. */
  readers?: Readonly<Record<string, BodyReader>> | undefined
}>

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml'])
const TEXT_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/x-ndjson',
])
const STRUCTURED_SUFFIX = /^application\/[\w.+-]+\+(json|xml)$/u
const MIN_TIMER_MS = 1000
const HEADERS = Object.freeze({
  accept:
    'text/markdown, text/html, application/xhtml+xml, text/plain;q=0.9, application/json;q=0.8, application/xml;q=0.8, */*;q=0.1',
  'user-agent': 'omne-harness-web/0.0.0',
})
const BYTES_HEADERS = Object.freeze({ accept: '*/*', 'user-agent': HEADERS['user-agent'] })

const isTextual = (mediaType: string): boolean =>
  mediaType.startsWith('text/') ||
  HTML_TYPES.has(mediaType) ||
  TEXT_TYPES.has(mediaType) ||
  STRUCTURED_SUFFIX.test(mediaType)

function target(value: string): Outcome<URL, WebFailure> {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return fail({ kind: 'invalid-url' })
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== ''
  )
    return fail({ kind: 'invalid-url' })
  url.hash = ''
  return succeed(url)
}

export type FetchedBytes = Readonly<{ finalUrl: string; mediaType: string; bytes: Uint8Array }>

type Landed = Readonly<{ url: URL; response: Response }>

/** One GET with redirects followed, every target checked, under the limits of Web; `take` reads the 2xx answer it lands on. */
async function landed<T>(
  input: Readonly<{ url: string }>,
  options: WebFetchOptions,
  signal: AbortSignal,
  headers: Readonly<Record<string, string>>,
  take: (at: Landed) => Promise<Outcome<T, WebFailure>>,
): Promise<Outcome<T, WebFailure>> {
  const first = target(input.url)
  if ('failure' in first) return first
  const timer = Math.max(options.timeoutMs, MIN_TIMER_MS)
  const timeouts = { connectTimeout: timer, headersTimeout: timer, bodyTimeout: timer }
  const agent =
    options.proxy === undefined
      ? new Agent(timeouts)
      : new ProxyAgent({ uri: options.proxy, proxyTunnel: true, ...timeouts })
  const total = AbortSignal.timeout(options.timeoutMs)
  const combined = AbortSignal.any([total, signal])
  try {
    let current = first.ok
    for (let hops = 0; ; hops += 1) {
      const response = await undiciFetch(current, {
        method: 'GET',
        redirect: 'manual',
        dispatcher: agent,
        signal: combined,
        headers,
      })
      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel()
        if (location === null) return fail({ kind: 'upstream', status: response.status })
        if (hops >= options.maxRedirects) return fail({ kind: 'redirect-limit' })
        let resolved: string
        try {
          resolved = new URL(location, current).href
        } catch {
          return fail({ kind: 'bad-redirect', to: location })
        }
        const next = target(resolved)
        if ('failure' in next) return fail({ kind: 'bad-redirect', to: resolved })
        current = next.ok
        continue
      }
      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel()
        return fail({ kind: 'upstream', status: response.status })
      }
      return await take({ url: current, response })
    }
  } catch (error) {
    return fail(classifyThrown(error, signal, total))
  } finally {
    await agent.destroy()
  }
}

async function readWith(
  reader: BodyReader,
  { url, response, mediaType }: Landed & Readonly<{ mediaType: string }>,
  signal: AbortSignal,
): Promise<Outcome<FetchedPage, WebFailure>> {
  const body = await readCapped(response.body, reader.maxBytes)
  const read = body.truncated
    ? { problem: `it is larger than ${String(reader.maxBytes)} bytes` }
    : await reader.read(body.bytes, signal)
  return 'problem' in read
    ? fail({ kind: 'not-text', mediaType, why: read.problem })
    : succeed({ finalUrl: url.href, mediaType, markdown: read.text, truncated: false })
}

export function fetchPage(
  input: Readonly<{ url: string }>,
  options: WebFetchOptions,
  signal: AbortSignal,
): Promise<Outcome<FetchedPage, WebFailure>> {
  return landed(input, options, signal, HEADERS, async ({ url, response }) => {
    const contentType = parseContentType(response.headers.get('content-type'))
    const { mediaType } = contentType
    if (!isTextual(mediaType)) {
      const reader = options.readers?.[mediaType]
      if (reader !== undefined) return readWith(reader, { url, response, mediaType }, signal)
      await response.body?.cancel()
      return fail({ kind: 'not-text', mediaType })
    }
    const body = await readCapped(response.body, options.maxBodyBytes)
    const text = decodeText(body, contentType)
    if ('failure' in text) return text
    const markdown = HTML_TYPES.has(mediaType) ? htmlToMarkdown(text.ok).markdown : text.ok
    return succeed({
      finalUrl: url.href,
      mediaType,
      markdown,
      truncated: body.truncated,
    })
  })
}

/** The whole body of one address, of any media type: never cut, whatever `maxBodyBytes` says. */
export function fetchBytes(
  input: Readonly<{ url: string }>,
  options: WebFetchOptions,
  signal: AbortSignal,
): Promise<Outcome<FetchedBytes, WebFailure>> {
  return landed(input, options, signal, BYTES_HEADERS, async ({ url, response }) => {
    const { mediaType } = parseContentType(response.headers.get('content-type'))
    const body = await readCapped(response.body, Number.POSITIVE_INFINITY)
    return succeed({ finalUrl: url.href, mediaType, bytes: body.bytes })
  })
}
